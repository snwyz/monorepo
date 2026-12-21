#!/usr/bin/env bash
# 公开本机默认值；只通过进程环境接收用户配置，不读取或搬运旧 .env。
set -euo pipefail
[[ "${NODE_ENV:-development}" != production ]] || { echo '本脚本禁止生产使用。' >&2; exit 1; }
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
export NODE_ENV=development HOST=127.0.0.1 PORT=3001
entry=src/main.ts
if [[ "${1:-}" == --users ]]; then
  entry=src/operations/users.ts
  shift
fi
if [[ "${1:-}" == --configured ]]; then
  shift
  # 用户明确选择私有配置启动；不在缺少配置时退回公开开发密钥。
  [[ -f .env.local ]] || { echo '缺少后端私有配置。' >&2; exit 1; }
  exec pnpm --config.verify-deps-before-run=false exec node --env-file=.env.local --import tsx "$entry" "$@"
fi
export AUTH_ENABLED=1
export AUTH_EMAIL_ENABLED="${AUTH_EMAIL_ENABLED:-0}"
export AUTH_ORIGIN="${AUTH_ORIGIN:-http://localhost:3000}"
export AUTH_NAMESPACE=roadbook-local
export AUTH_DATABASE_URL=postgresql://roadbook_runtime:rb_runtime_dev_only@127.0.0.1:15432/roadbook_dev
export AUTH_REDIS_URL=redis://:rb_redis_dev_only@127.0.0.1:16379/0
export AUTH_GATEWAY_KEY="${AUTH_GATEWAY_KEY:-3333333333333333333333333333333333333333333333333333333333333333}"
export AUTH_HMAC_KEY="${AUTH_HMAC_KEY:-1111111111111111111111111111111111111111111111111111111111111111}"
export AUTH_ENCRYPTION_KEY="${AUTH_ENCRYPTION_KEY:-2222222222222222222222222222222222222222222222222222222222222222}"
exec pnpm --config.verify-deps-before-run=false exec tsx "$entry" "$@"
