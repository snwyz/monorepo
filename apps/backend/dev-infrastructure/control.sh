#!/usr/bin/env bash
# 本机唯一入口；不隐式读取 .env，不含迁移、seed 或删除数据命令。
set -euo pipefail
infra_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_dir="$(cd -- "$infra_dir/../../.." && pwd)"
set -a
source "$infra_dir/development.env.example"
set +a
compose() {
  docker compose --env-file "$infra_dir/development.env.example" --project-directory "$repo_dir" --project-name roadbook-local --file "$repo_dir/docker-compose.yml" "$@"
}
require_local_docker() {
  local endpoint
  if [[ -n "${DOCKER_CONTEXT:-}" ]]; then
    endpoint="$(docker context inspect "$DOCKER_CONTEXT" --format '{{.Endpoints.docker.Host}}')"
  else
    endpoint="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
  fi
  case "$endpoint" in unix://*) ;; *) echo '拒绝远程 Docker 引擎。' >&2; exit 1 ;; esac
}
case "${1:-help}" in
  config) compose config --quiet ;;
  start) require_local_docker; compose up --detach --wait --wait-timeout 60 --pull never ;;
  status) require_local_docker; compose ps ;;
  stop) require_local_docker; compose stop ;;
  check)
    require_local_docker
    compose exec -T postgres psql -X -U roadbook_owner -d roadbook_dev -v ON_ERROR_STOP=1 < "$infra_dir/postgres/check-permissions.sql"
    node "$infra_dir/verify-local.mjs"
    ;;
  *) echo '用法：bash apps/backend/dev-infrastructure/control.sh config|start|status|stop|check' ;;
esac
