"""上海生产监控。只读取数值、状态和脱敏的生产认证日志。"""
import datetime as dt
import http.client
import re
import shutil
import socket
import ssl
import subprocess
from pathlib import Path

CST = dt.timezone(dt.timedelta(hours=8))
GATEWAY = "roadbook-preview-gateway-gateway-1"
PROD = "roadbook-production-"
BACKUPS = Path("/var/lib/roadbook/production/backups")
# 最近一次核实的套餐。网卡统计从首次采样起算，不能替代腾讯云账单。
MONTH_BYTES = 500 * 10**9
LINK_MBPS = 5


def run(*args):
    return subprocess.check_output(args, timeout=4, stderr=subprocess.DEVNULL,
                                   text=True, errors="replace").strip()


def host(state, now):
    mem = dict(re.findall(r"^(MemTotal|MemAvailable):\s+(\d+)", Path("/proc/meminfo").read_text(), re.M))
    disk = shutil.disk_usage("/")
    data = dict(memory=round(100 - 100 * int(mem["MemAvailable"]) / int(mem["MemTotal"]), 2),
                disk=round(100 * disk.used / disk.total, 2))
    values = list(map(int, Path("/proc/stat").read_text().splitlines()[0].split()[1:9]))
    total, idle = sum(values), values[3] + values[4]
    tx = int(Path("/sys/class/net/eth0/statistics/tx_bytes").read_text())
    month = dt.datetime.fromtimestamp(now, CST).strftime("%Y-%m")
    old = state.get("host", {})
    seconds = now - old.get("time", now)
    used = old["used"] if old.get("month") == month else 0
    if seconds > 0:
        ticks = total - old["total"]
        if ticks > 0 and seconds < 100:
            data["cpu"] = round(100 * (1 - (idle - old["idle"]) / ticks), 2)
        delta = max(0, tx - old["tx"])
        if old["month"] == month:
            used += delta
        if seconds < 100:
            data["bandwidth"] = round(100 * delta * 8 / seconds / (LINK_MBPS * 10**6), 2)
    state["host"] = dict(time=now, total=total, idle=idle, tx=tx, used=used, month=month)
    data["traffic"] = round(100 * used / MONTH_BYTES, 5)
    data["tx_mb"] = round(used / 10**6, 2)
    return data


def containers():
    names = {PROD + x + "-1": x for x in ("backend", "postgres", "redis")}
    names[GATEWAY] = "gateway"
    data = {label: False for label in names.values()}
    for row in run("docker", "ps", "--format", "{{.Names}}|{{.Status}}").splitlines():
        name, status = row.split("|", 1)
        if name in names:
            data[names[name]] = status.startswith("Up ") and (name == GATEWAY or "(healthy)" in status)
    return data


def database():
    sql = """SELECT count(*) FILTER (WHERE pid <> pg_backend_pid()),
        current_setting('max_connections')::int,
        coalesce((SELECT reserved_count FROM identity.identity_email_budget
        WHERE budget_day = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date), 0)
        FROM pg_stat_activity WHERE backend_type = 'client backend'"""
    used, maximum, mail = map(int, run(
        "docker", "exec", "-e", "PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=2000",
        PROD + "postgres-1", "psql", "-XAt", "-U", "roadbook_prod_admin",
        "-d", "roadbook_production", "-c", sql).split("|"))
    return dict(pg_usage=round(100 * used / maximum, 2), mail=mail)


def redis():
    output = run("docker", "exec", PROD + "redis-1", "sh", "-c",
                 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli INFO memory')
    info = dict(re.findall(r"^(used_memory|maxmemory):(\d+)", output, re.M))
    return dict(redis_usage=round(100 * int(info["used_memory"]) / int(info["maxmemory"]), 2))


def backup(now):
    latest = max((f.stat().st_mtime for f in BACKUPS.glob("roadbook-*.dump.gpg")
                  if f.stat().st_size and Path(str(f) + ".sha256").is_file()), default=0)
    ok = (run("systemctl", "show", "roadbook-production-backup.service", "-p", "Result", "--value") == "success"
          and run("systemctl", "show", "roadbook-production-backup.timer", "-p", "ActiveState", "--value") == "active")
    return dict(backup=bool(ok and latest and now - latest < 26 * 3600),
                backup_hours=round((now - latest) / 3600, 1) if latest else None)


def check_gateway(now):
    # IP 证书有效期只有约 6 天，按 24 小时预警。连接本机并核对公网 IP 证书。
    with socket.create_connection(("127.0.0.1", 443), timeout=4) as raw:
        with ssl.create_default_context().wrap_socket(raw, server_hostname="111.229.179.205") as tls:
            hours = (ssl.cert_time_to_seconds(tls.getpeercert()["notAfter"]) - now) / 3600
    return dict(origin_hours=round(hours, 1))


def check_site(now):
    conn = http.client.HTTPSConnection("qqmap.app", timeout=6)
    try:
        conn.connect()
        days = (ssl.cert_time_to_seconds(conn.sock.getpeercert()["notAfter"]) - now) / 86400
        conn.request("HEAD", "/", headers={"User-Agent": "Roadbook-Availability/1.0"})
        return dict(site=conn.getresponse().status, site_days=round(days, 2))
    finally:
        conn.close()


def summarize(lines, now):
    result = dict(requests=0, errors=0, throttled=0, max_ms=0)
    for line in lines:
        m = re.fullmatch(r"RB1 (\d+)\.\d+ (session|password|email|google|other) (\d{3}) (\d+\.\d+)", line)
        if not m or not now - 300 <= int(m[1]) < now:
            continue
        result["requests"] += 1
        result["errors"] += int(m[3].startswith("5"))
        result["throttled"] += int(m[3] == "429")
        result["max_ms"] = max(result["max_ms"], round(float(m[4]) * 1000))
    result["truncated"] = len(lines) >= 5000
    return result


def access(now):
    lines = run("docker", "logs", "--tail", "5000", "--since", str(now-300),
                "--until", str(now), GATEWAY).splitlines()
    return summarize(lines, now)


def sample(state, now):
    data = {"time": now, "failed": []}
    checks = {"主机": lambda: host(state, now), "容器": containers, "数据库": database,
              "缓存": redis, "备份": lambda: backup(now), "认证日志": lambda: access(now)}
    if now // 300 != state.get("slot"):
        state["slot"] = now // 300
        checks["源站证书"] = lambda: check_gateway(now)
        checks["正式站"] = lambda: check_site(now)
    for name, fn in checks.items():
        try:
            data.update(fn())
        except Exception:
            data["failed"].append(name)
    return data
