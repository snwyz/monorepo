"""模拟 Docker 和状态文件，不访问 SSH、生产目录或真实镜像。"""
from copy import deepcopy
import unittest
from unittest.mock import patch
from server.releases import production as p


class SwitchTests(unittest.TestCase):
    old = "sha256:" + "a" * 64
    new = "sha256:" + "b" * 64
    rev = "c" * 40

    def setUp(self):
        self.live = {"image": self.old, "id": "one", "health": "healthy"}
        self.state = {"versions": [], "last": None}
        self.tags = {}
        self.broken = set()
        self.switched = []
        self.progress = []
        self.plan = {"kind": "publish", "from": self.old, "expected": "one",
                     "target": self.rev, "upload": "roadbook-backend:upload-" + "d" * 32}
        for key, func in {
            "docker": self.docker, "atomic": self.write, "container": lambda: self.live,
            "progress": self.progress.append,
            "snapshot": lambda: deepcopy({**self.live, **self.state}),
        }.items():
            change = patch.object(p, key, func)
            change.start()
            self.addCleanup(change.stop)

    def write(self, path, value):
        if path == p.STATE:
            self.state = deepcopy(value)
        else:
            self.assertEqual(path, p.OVERRIDE)
            self.candidate = self.tags[value["services"]["backend"]["image"]]

    def docker(self, *args, timeout=None):
        if args[:2] == ("image", "tag"):
            self.tags[args[-1]] = args[-2]
        elif args[:2] == ("image", "inspect"):
            if args[-1] == self.plan["upload"]:
                return self.new + " linux/amd64 " + self.rev
            return self.tags[args[-1]]
        elif args[0] == "compose":
            self.assertIn("--no-deps", args)
            self.assertIn("--wait", args)
            self.assertEqual(args[-1], "backend")
            self.switched.append(self.candidate)
            self.live.update(image=self.candidate, id="next", health="healthy")
            if self.candidate in self.broken:
                raise RuntimeError("健康检查失败")
        else:
            self.assertEqual(args[:2], ("exec", p.SERVICE))

    def test_publish_and_manual_rollback(self):
        self.assertEqual(p.switch(self.plan), "success")
        self.assertEqual(self.state["versions"][1]["image"], self.old)
        self.assertEqual(p.switch(dict(kind="rollback", expected="next", target=self.old,
                                       **{"from": self.new})), "success")
        self.assertEqual(self.switched, [self.new, self.old])
        self.assertEqual([v for v in self.progress if ":" not in v], ["probe", "probe"])
        self.assertIn("info:存活接口与匿名会话均已通过", self.progress)
        self.assertEqual(self.state["versions"][0]["image"], self.old)

    def test_auto_restore(self):
        self.broken.add(self.new)
        self.assertEqual(p.switch(self.plan), "restored")
        self.assertEqual(self.switched, [self.new, self.old])
        self.assertEqual(self.state["last"]["result"], "restored")
        self.assertEqual([v for v in self.progress if ":" not in v], ["restore"])
        self.assertTrue(any(v.startswith("error:") for v in self.progress[:self.progress.index("restore")]))
        self.assertEqual(len(self.state["versions"]), 1)

    def test_both_failed(self):
        self.broken.update([self.new, self.old])
        self.assertEqual(p.switch(self.plan), "failed")
        self.assertEqual(self.state["versions"][0]["image"], self.old)

    def test_diagnostics_hide_raw_errors(self):
        failure = p.subprocess.CalledProcessError(1, ["docker", "compose"], stderr="secret unhealthy")
        self.assertEqual(p.diagnose(failure), "容器健康状态异常")
        failure = p.subprocess.CalledProcessError(12, ["docker", "exec"], stderr="secret")
        self.assertEqual(p.diagnose(failure), "匿名会话检查未通过")
        self.assertNotIn("secret", p.diagnose(RuntimeError("secret")))

    def test_drift_and_unrecognized_target(self):
        for change in [{"expected": "other"}, {"target": "e" * 40}, {"kind": "rollback", "target": self.new}]:
            with self.assertRaises((ValueError, StopIteration)):
                p.switch({**self.plan, **change})
        self.assertFalse(self.switched)

    def test_recovery_without_running_container(self):
        self.live.update(image="", id="", health="missing")
        self.state["versions"] = [{"image": self.old, "revision": None, "at": None}]
        self.assertEqual(p.switch({"kind": "rollback", "from": "", "expected": "", "target": self.old}), "success")
        self.assertEqual(self.switched, [self.old])

    def test_status_filters_missing_images_and_reports_lock(self):
        self.state["versions"] = [{"image": self.old}, {"image": self.new}]
        def lookup(image):
            if image == self.new:
                raise p.subprocess.CalledProcessError(1, "inspect")
            return image
        with patch.object(p.fcntl, "flock", side_effect=BlockingIOError), patch.object(p, "image_id", lookup):
            result = p.status(1)
            self.assertTrue(result["switching"])
            self.assertEqual(result["versions"], [{"image": self.old}])

    def test_read_releases_shared_lock_before_docker_inspection(self):
        with patch.object(p.fcntl, "flock") as lock:
            def inspect():
                lock.assert_called_with(1, p.fcntl.LOCK_UN)
                return {**self.live, **self.state}
            with patch.object(p, "snapshot", inspect):
                self.assertFalse(p.status(1)["switching"])
        self.assertFalse(self.switched)
