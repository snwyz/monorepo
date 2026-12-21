"""由本机 Admin 经 SSH 在生产主机执行。只操作后端服务，输出不包含运行配置。"""
import datetime
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path("/opt/roadbook/production")
STATE = ROOT / "admin-releases.json"
OVERRIDE = ROOT / "compose.admin-release.yml"
SERVICE = "roadbook-production-backend-1"
COMPOSE = ["compose", "-p", "roadbook-production", "--env-file", "/etc/roadbook/production/compose.env",
           "-f", "compose.production.yml", "-f", "compose.route-cache.yml", "-f", OVERRIDE.name]
SHA = r"sha256:[0-9a-f]{64}"
REV = r"[0-9a-f]{40}"
PROBE = """
(async () => {
  const r = await fetch('http://127.0.0.1:3001/api/health', {signal: AbortSignal.timeout(4000)});
  if (!r.ok || (await r.json()).status !== 'ok') process.exit(11);
  const session = await fetch('http://127.0.0.1:3001/api/auth/session', {
    signal: AbortSignal.timeout(4000), redirect: 'error',
    headers: {'x-roadbook-gateway-key':process.env.AUTH_GATEWAY_KEY, 'x-roadbook-client-ip':'127.0.0.1'}
  });
  if (!session.ok || (await session.json()).account !== null) process.exit(12);
})().catch(e => process.exit(e.name === 'TimeoutError' ? 13 : 14))
"""


class ReleaseError(ValueError):
    pass


def require(condition, reason="版本或运行环境不匹配"):
    if not condition:
        raise ReleaseError(reason)


def docker(*args, timeout=15):
    return subprocess.run(["docker", *args], check=True, timeout=timeout, text=True,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE).stdout.strip()


def atomic(path, value):
    temp = path.with_suffix(".pending")
    with temp.open("w", encoding="utf8") as f:
        json.dump(value, f)
        f.flush()
        os.fsync(f.fileno())
    temp.replace(path)


def container():
    names = docker("ps", "-a", "--filter", "name=^/" + SERVICE + "$", "--format", "{{.Names}}")
    if not names:
        return {"id": "", "image": "", "health": "missing"}
    fields = ("{{.Id}} {{.Image}} {{if .State.Running}}{{.State.Health.Status}}{{else}}stopped{{end}} "
              '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}}')
    cid, image, health, project, service = docker("inspect", "-f", fields, SERVICE).split()
    require(project == "roadbook-production" and service == "backend" and re.fullmatch(SHA, image))
    return {"id": cid, "image": image, "health": health}


def image_id(ref):
    return docker("image", "inspect", "-f", "{{.Id}}", ref)


def snapshot():
    current = container()
    state = json.loads(STATE.read_text()) if STATE.exists() else {"versions": [], "last": None}
    return {**current, **state}


def status(lock):
    try:
        fcntl.flock(lock, fcntl.LOCK_SH | fcntl.LOCK_NB)
        # 只探测是否有切换任务，不在 Docker 查询期间占用发布锁。
        fcntl.flock(lock, fcntl.LOCK_UN)
        busy = False
    except BlockingIOError:
        busy = True
    data = snapshot()
    # 历史记录不保证镜像仍在本机，外部清理后不能继续提供无效回滚入口。
    available = []
    for version in data["versions"]:
        image = version["image"]
        require(re.fullmatch(SHA, image))
        try:
            if image_id(image) == image:
                available.append(version)
        except subprocess.CalledProcessError:
            continue
    return {**data, "versions": available, "switching": busy}


def pin(image):
    require(re.fullmatch(SHA, image))
    tag = "roadbook-backend:admin-" + image[7:]
    docker("image", "tag", image, tag)
    require(image_id(tag) == image)
    return tag


def progress(step):
    # SSH 进度通道断开不能中断主机切换或影响恢复结果。
    try:
        os.write(1, (step + "\n").encode())
    except OSError:
        pass


def audit(message, level="info"):
    progress(level + ":" + message)


def diagnose(error):
    if isinstance(error, ReleaseError):
        return str(error)
    if isinstance(error, subprocess.TimeoutExpired):
        return "容器命令执行超时，已等待 " + str(error.timeout) + " 秒"
    if isinstance(error, subprocess.CalledProcessError):
        if error.cmd[1] == "exec":
            return {11: "存活检查未通过", 12: "匿名会话检查未通过",
                    13: "接口探测超时", 14: "接口连接或响应解析失败"}.get(
                        error.returncode, "健康检查命令失败，退出码 " + str(error.returncode))
        detail = (error.stderr or "").lower()
        for marker, reason in [
            ("unhealthy", "容器健康状态异常"), ("no space left", "服务器磁盘空间不足"),
            ("timed out", "等待容器就绪超时"), ("permission denied", "服务器执行权限不足"),
            ("no such image", "目标镜像不存在"), ("no such container", "目标容器不存在"),
            ("is not set", "部署配置缺少必需参数"), ("conflict", "容器名称或资源冲突"),
        ]:
            if marker in detail:
                return reason
        return "容器命令失败，退出码 " + str(error.returncode)
    if isinstance(error, BlockingIOError):
        return "另一项任务正在切换生产版本"
    if isinstance(error, PermissionError):
        return "无权访问生产部署目录或执行命令"
    if isinstance(error, FileNotFoundError):
        return "部署目录或必要工具不存在"
    if isinstance(error, StopIteration):
        return "目标镜像不在历史版本中"
    return "服务器执行异常，请核对主机状态"


def activate(image, tag, restoring=False):
    require(image_id(tag) == image, "镜像标签与目标摘要不一致")
    audit("已核对镜像摘要，正在写入后端镜像配置")
    atomic(OVERRIDE, {"services": {"backend": {"image": tag}}})
    audit("正在重建后端容器，等待就绪的时限为 90 秒")
    docker(*COMPOSE, "up", "-d", "--no-deps", "--no-build", "--pull", "never",
           "--force-recreate", "--wait", "--wait-timeout", "90", "backend", timeout=130)
    if not restoring:
        progress("probe")
    audit("容器已就绪，正在核对实际运行镜像")
    current = container()
    require(current["image"] == image, "实际运行镜像与目标不一致")
    require(current["health"] == "healthy", "后端容器未通过健康检查")
    audit("运行镜像一致，正在检查存活接口与匿名会话")
    docker("exec", SERVICE, "node", "-e", PROBE)
    audit("存活接口与匿名会话均已通过")


def switch(plan):
    current = snapshot()
    require(plan["expected"] == current["id"] and plan["from"] == current["image"],
            "生产容器或镜像已变化，拒绝覆盖")
    audit("已获得生产切换锁，当前容器与确认单一致")
    versions = current["versions"]
    if plan["kind"] == "publish":
        require(current["health"] == "healthy" and re.fullmatch(REV, plan["target"]))
        ref = plan["upload"]
        require(re.fullmatch(r"roadbook-backend:upload-[a-f0-9]{32}", ref))
        meta = '{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}'
        target, arch, revision = docker("image", "inspect", "-f", meta, ref).split()
        require(arch == "linux/amd64" and revision == plan["target"], "上传镜像架构或提交标识不一致")
    else:
        require(plan["kind"] == "rollback")
        target = plan["target"]
        revision = next(v["revision"] for v in versions if v["image"] == target)
    require(target != current["image"] or current["health"] != "healthy")
    candidate = pin(target)
    previous = current["image"] if current["health"] == "healthy" else None
    fallback = pin(previous) if previous else None
    if previous:
        original = next((v for v in versions if v["image"] == previous),
                        {"image": previous, "revision": None, "at": None})
        versions = [original] + [v for v in versions if v["image"] != previous][:2]

    def save(result):
        at = datetime.datetime.now(datetime.timezone.utc).isoformat()
        event = {"kind": plan["kind"], "target": target, "result": result, "at": at}
        atomic(STATE, {"versions": versions, "last": event})
        return result

    save("running")
    try:
        activate(target, candidate)
    except Exception as error:
        audit(diagnose(error), "error")
        if fallback:
            try:
                progress("restore")
                activate(previous, fallback, restoring=True)
            except Exception as recovery_error:
                audit(diagnose(recovery_error), "error")
                return save("failed")
            return save("restored")
        audit("没有可自动恢复的健康旧镜像", "error")
        return save("failed")
    versions = [{"image": target, "revision": revision, "at": datetime.datetime.now(datetime.timezone.utc).isoformat()}] + [
        v for v in versions if v["image"] != target][:2]
    return save("success")


def main():
    os.umask(0o077)
    os.chdir(ROOT)
    plan = json.loads(sys.argv[1])
    # 对部署目录加互斥锁，不影响只读状态查询。切换在独立 systemd 单元中完成。
    lock = os.open(ROOT, os.O_RDONLY)
    if plan is None:
        return status(lock)
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    return switch(plan)


if __name__ == "__main__":
    try:
        result = main()
    except Exception as error:
        audit(diagnose(error), "error")
        sys.exit(1)
    print(json.dumps(result))
