"""每分钟一次。故障和恢复按批次推送；只在投递成功后确认通知。"""
import datetime as dt
import http.client
import json
import os
import sys
import time
import uuid
from pathlib import Path

from collect import CST, sample

ROOT = Path("/var/lib/roadbook-monitor")
CONFIG = Path("/etc/roadbook/production/monitor/feishu")
APP = "cli_abaa51fd983adcc2"


def feishu(path, data, token=None):
    client = http.client.HTTPSConnection("open.feishu.cn", timeout=5)
    headers = {"Content-Type": "application/json; charset=utf-8"}
    if token:
        headers["Authorization"] = "Bearer " + token
    try:
        client.request("POST", "/open-apis/" + path, json.dumps(data).encode(), headers)
        response = client.getresponse()
        result = json.loads(response.read(65536))
        if response.status != 200 or result.get("code") != 0:
            code = result.get("code")
            print("飞书投递失败", response.status, code if isinstance(code, int) else "-")
            raise RuntimeError("飞书返回非成功状态")
        return result
    finally:
        client.close()


def send(text, nonce):
    person, key = CONFIG.read_text().splitlines()
    token = feishu("auth/v3/tenant_access_token/internal",
                   dict(app_id=APP, app_secret=key))["tenant_access_token"]
    message = feishu("im/v1/messages?receive_id_type=open_id", dict(
        receive_id=person, msg_type="text", content=json.dumps({"text": text}, ensure_ascii=False),
        uuid=nonce), token)
    if not message["data"]["message_id"]:
        raise RuntimeError("无消息回执")


def conditions(m):
    def above(key, title, limit, n=1, unit="%"):
        if key in m:
            yield key, title, m[key] >= limit, n, f"{m[key]}{unit}"
    yield from above("cpu", "CPU 持续高负载", 80, 5)
    yield from above("bandwidth", "出口带宽持续偏高（按 5 Mbps 估算）", 80, 5)
    yield from above("memory", "内存使用", 85)
    yield from above("disk", "磁盘使用", 80)
    yield from above("pg_usage", "数据库连接占用", 80)
    yield from above("redis_usage", "Redis 内存", 80)
    yield from above("mail", "邮件日预算预留", 160, 1, " / 200 封")
    yield from above("errors", "生产认证近 5 分钟 5xx", 5, 1, " 次")
    if "traffic" in m:
        for limit in (60, 80, 95):
            yield "tx" + str(limit), f"月出流量估算达到 {limit}%", m["traffic"] >= limit, 1, f'{m["tx_mb"]} MB'
    for key, title in (("backend", "登录服务"), ("postgres", "PostgreSQL"), ("redis", "Redis"),
                       ("gateway", "共享网关"), ("backup", "备份状态、定时器或备份时效")):
        if key in m:
            yield key, title, not m[key], 1 if key == "backup" else 3, "异常"
    if "truncated" in m:
        yield "truncated", "认证日志超过采样上限", m["truncated"], 1, "窗口统计不完整"
    if "site" in m or "正式站" in m["failed"]:
        yield "site", "上海到正式站首页", m.get("site") != 200, 3, str(m.get("site", "连接异常"))
    if "site_days" in m:
        yield "site_cert", "正式站证书剩余时间", m["site_days"] < 14, 1, f'{m["site_days"]} 天'
    if "origin_hours" in m or "源站证书" in m["failed"]:
        yield "origin", "网关短期证书", m.get("origin_hours", 0) < 24, 1, (
            f'剩余 {m["origin_hours"]} 小时' if "origin_hours" in m else "连接或校验失败")
    for name in ("主机", "容器", "数据库", "缓存", "备份", "认证日志"):
        yield "read" + name, name + "指标采集", name in m["failed"], 3, "连续失败"


def advance(state, metrics):
    now = metrics["time"]
    rules = state.setdefault("rules", {})
    for key, title, bad, minimum, detail in conditions(metrics):
        r = rules.setdefault(key, {"active": False, "sent": False})
        gap = 400 if key in ("site", "origin", "site_cert") else 100
        if now - r.get("last", 0) > gap or r.get("bad") != bad:
            r["count"] = 0
        r.update(title=title, last=now, bad=bad, detail=detail, count=r["count"] + 1)
        if r["count"] >= (minimum if bad else 2) and r["active"] != bad:
            r.update(active=bad, changed=now)
    if state.get("pending"):
        return
    changes = {key: r["active"] for key, r in rules.items() if r["active"] != r["sent"]}
    if not changes:
        return
    lines = ["RoadBook · 生产监控", stamp(now)]
    for key, bad in changes.items():
        r = rules[key]
        lines.append(("🔴 告警  " + r["title"] + " · " + r["detail"]) if bad else ("🟢 已恢复  " + r["title"]))
    state["pending"] = dict(text="\n".join(lines), nonce=str(uuid.uuid4()), changes=changes,
                            retry=now, attempts=0)


def stamp(now):
    return dt.datetime.fromtimestamp(now, CST).strftime("%Y-%m-%d %H:%M 北京时间")


def persist(state):
    temp = ROOT / "state.new"
    temp.write_text(json.dumps(state, ensure_ascii=False))
    temp.replace(ROOT / "state.json")


def deliver(state, now):
    pending = state.get("pending")
    if not pending or now < pending["retry"]:
        return
    pending["attempts"] += 1
    pending["retry"] = now + min(900, 60 * 2 ** min(pending["attempts"]-1, 4))
    persist(state)
    send(pending["text"], pending["nonce"])
    for key, value in pending["changes"].items():
        state["rules"][key]["sent"] = value
    del state["pending"]
    persist(state)
    print("飞书批次已送达接口", len(pending["changes"]))


def main():
    os.umask(0o077)
    now = int(time.time())
    if sys.argv[1:] == ["--acceptance"]:
        marker = ROOT / "acceptance"
        with marker.open("x") as lock:
            lock.write(str(now))
        send("✅ RoadBook · 生产监控验收\n" + stamp(now) +
             "\n这是一次接入测试。后续仅在异常或恢复时通知。"
             "\n检查范围包括登录服务、主机资源、数据库、缓存、备份、证书及正式站首页。"
             "\n网卡月流量从监控启用时开始估算，以腾讯云账单为准。",
             "roadbook-monitor-acceptance-v1")
        print("验收消息已获飞书回执")
        return
    path = ROOT / "state.json"
    state = json.loads(path.read_text()) if path.exists() else {}
    metrics = sample(state, now)
    advance(state, metrics)
    if sys.argv[1:] == ["--check"]:
        print(json.dumps(metrics, ensure_ascii=False), "待告警", bool(state.get("pending")))
        return
    if sys.argv[1:]:
        raise ValueError("参数无效")
    # 只轮换本程序的七个日文件，不触及业务日志与备份。
    day = (now + 8 * 3600) // 86400
    log = ROOT / f"metrics-{day % 7}.jsonl"
    with log.open("a" if day == state.get("day") else "w") as f:
        f.write(json.dumps(metrics, ensure_ascii=False) + "\n")
    state["day"] = day
    persist(state)
    deliver(state, now)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("监控执行失败", type(error).__name__, file=sys.stderr)
        sys.exit(1)
