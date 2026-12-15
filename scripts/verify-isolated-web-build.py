#!/usr/bin/env python3
"""在仓库内隔离副本执行生产构建；排除私有配置，禁止安装依赖。"""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
validation = root / ".validation"
validation.mkdir(exist_ok=True)
stage = Path(tempfile.mkdtemp(prefix="p1p2-web-", dir=validation))
files = subprocess.check_output(["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"], cwd=root).decode().split("\0")
files = [name for name in files if name]
ignored = subprocess.run(["git", "check-ignore", "--no-index", "--stdin", "-z"], cwd=root, input="\0".join(files).encode()+b"\0", capture_output=True).stdout.decode().split("\0")
allowed_roots = ("apps/roadbook-web/", "packages/map/", "packages/config/", "packages/route-import/", "packages/route-agent/")
root_files = {"package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"}
count = 0
for name in files:
    path = Path(name)
    if name in ignored or path.name.startswith(".env") or not (name.startswith(allowed_roots) or name in root_files):
        continue
    if (root/path).is_symlink():
        continue
    destination = stage/path
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(root/path, destination)
    count += 1
# 只连接已存在的依赖目录；不执行依赖安装。
for parent in ["", "apps/roadbook-web", "packages/map", "packages/config", "packages/route-import", "packages/route-agent"]:
    source = root/parent/"node_modules"
    target = stage/parent/"node_modules"
    if source.exists() and not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        target.symlink_to(source, target_is_directory=True)
env = {name: os.environ[name] for name in ("PATH", "HOME", "TMPDIR") if name in os.environ}
env.update({"NODE_ENV": "production", "NEXT_TELEMETRY_DISABLED": "1", "NEXT_PUBLIC_AMAP_KEY": "synthetic-build-key", "NEXT_PUBLIC_TENCENT_MAP_KEY": "synthetic-build-key"})
(validation/"latest-web-build.txt").write_text(str(stage))
print(f"隔离副本已准备：{count} 个文件；真实环境文件未复制。", flush=True)
# Webpack 允许复用隔离目录外的本机依赖链接，避免 Turbopack 根目录越界。
result = subprocess.run(["node", str(root/"apps/roadbook-web/node_modules/next/dist/bin/next"), "build", "--webpack"], cwd=stage/"apps/roadbook-web", env=env)
sys.exit(result.returncode)
