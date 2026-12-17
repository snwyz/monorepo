import unittest
from unittest.mock import patch
from collect import summarize
from monitor import advance, deliver


class MonitorTests(unittest.TestCase):
    def setUp(self):
        self.state = {}
        self.now = 1800000000

    def step(self, n=1, **values):
        for _ in range(n):
            self.now += 60
            advance(self.state, dict({"time": self.now, "failed": []}, **values))

    @patch("monitor.persist")
    @patch("monitor.send")
    def test_single_batch_and_recovery(self, send, persist):
        self.step(4, cpu=90)
        self.assertNotIn("pending", self.state)
        self.step(cpu=91, mail=160, errors=5)
        self.assertEqual(len(self.state["pending"]["changes"]), 3)
        deliver(self.state, self.now)
        self.step(3, cpu=95, mail=170, errors=6)
        self.assertNotIn("pending", self.state)
        self.step(cpu=1, errors=0)
        self.assertNotIn("pending", self.state)
        self.step(cpu=1, errors=0)
        self.assertEqual(self.state["pending"]["changes"], {"cpu": False, "errors": False})
        deliver(self.state, self.now)
        self.assertEqual(send.call_count, 2)

    @patch("monitor.persist")
    @patch("monitor.send", side_effect=[TimeoutError, None])
    def test_retry(self, send, persist):
        self.step(3, backend=False)
        with self.assertRaises(TimeoutError):
            deliver(self.state, self.now)
        deliver(self.state, self.now + 20)
        self.assertEqual(send.call_count, 1)
        deliver(self.state, self.now + 61)
        self.assertEqual(send.call_args_list[0], send.call_args_list[1])
        self.assertNotIn("pending", self.state)

    def test_site_cadence(self):
        for _ in range(2):
            self.step(site=503)
            self.step(4)
        self.assertNotIn("pending", self.state)
        self.step(failed=["正式站"])
        self.assertEqual(self.state["pending"]["changes"], {"site": True})

    def test_gap(self):
        self.step(4, cpu=99)
        self.now += 180
        self.step(cpu=99)
        self.assertNotIn("pending", self.state)

    def test_tls_and_budget(self):
        self.step(origin_hours=26, site_days=20, traffic=59, tx_mb=1)
        self.assertNotIn("pending", self.state)
        self.step(origin_hours=22, site_days=13, traffic=61, tx_mb=2, backup=False)
        self.assertEqual(set(self.state["pending"]["changes"]), {"origin", "site_cert", "tx60", "backup"})

    def test_log_minimization(self):
        lines = ["RB1 999.123 google 503 0.090", "RB1 800.400 email 429 0.200",
                 "RB1 1000.100 email 500 0.005", "RB1 699.901 session 500 0.300",
                 "RB1 995.101 private 503 0.123", "unknown"]
        self.assertEqual(summarize(lines, 1000), dict(requests=2, errors=1, throttled=1,
                                                     max_ms=200, truncated=False))

    def test_partial_failure(self):
        self.step(3, failed=["备份", "数据库"], redis_usage=10)
        self.assertEqual(set(self.state["pending"]["changes"]), {"read备份", "read数据库"})

    def test_no_fake_recovery(self):
        self.step(3, redis=False)
        self.step(2, failed=["容器"])
        self.assertTrue(self.state["rules"]["redis"]["active"])


if __name__ == "__main__":
    unittest.main()
