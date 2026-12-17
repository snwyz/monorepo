#!/usr/bin/env bash
# 仅部署到上海预发目录。共享网关依赖预发网络，禁止用 compose down 清场。
set -euo pipefail
umask 077
cd /opt/roadbook/preview
exec 9>preview-session.lock
flock -n 9 || { echo '已有预发验证任务'; exit 1; }
project=roadbook-preview
pg=roadbook-preview-postgres-1
app=roadbook-preview-backend-1
compose() {
  docker compose -p "$project" --env-file /etc/roadbook/preview/compose.env \
    -f compose.preview.yml -f compose.route-cache.yml "$@"
}
volumes=(roadbook-preview_postgres-data roadbook-preview_redis-data)
verify_ownership() {
  local v service c
  for service in postgres redis backend; do
    c="$project-$service-1"
    if docker inspect --type container "$c" >/dev/null 2>&1; then
      [[ $(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}:{{index .Config.Labels "com.docker.compose.service"}}' "$c") == "$project:$service" ]]
      if [[ $service != backend ]]; then
        [[ $(docker inspect --format '{{range .Mounts}}{{.Name}}{{end}}' "$c") == "${project}_$service-data" ]]
      fi
    fi
  done
  for v in "${volumes[@]}"; do
    if docker volume inspect "$v" >/dev/null 2>&1; then
      [[ $(docker volume inspect "$v" --format '{{index .Labels "com.docker.compose.project"}}_{{index .Labels "com.docker.compose.volume"}}') == "$v" ]]
    fi
  done
}
destroy() {
  local v
  verify_ownership
  compose rm -s -f backend postgres redis
  for v in "${volumes[@]}"; do
    if docker volume inspect "$v" >/dev/null 2>&1; then docker volume rm "$v"; fi
  done
  docker info --format '{{.ServerVersion}}' >/dev/null
  [[ -z $(docker ps -aq --filter label=com.docker.compose.project="$project") ]]
  [[ -z $(docker volume ls -q --filter label=com.docker.compose.project="$project") ]]
  echo '预发服务及专属数据卷已清理'
}
sql() {
  docker exec -i "$pg" psql -X -qAt -U roadbook_preview_admin -d roadbook_preview \
    -v ON_ERROR_STOP=1 -v runtime_role=roadbook_preview_runtime "$@"
}
initialize() {
  # 通过一次性进程生成 SCRAM 校验值，凭据不落盘，不输出到终端。
  compose run --rm -T --no-deps --pull never backend node -e '
    const crypto = require("node:crypto");
    const u = new URL(process.env.AUTH_DATABASE_URL);
    if (u.username !== "roadbook_preview_runtime" || u.pathname !== "/roadbook_preview" || !u.password) process.exit(1);
    const salt = crypto.randomBytes(16);
    const key = crypto.pbkdf2Sync(decodeURIComponent(u.password),salt,4096,32,"sha256");
    const mac = text => crypto.createHmac("sha256",key).update(text).digest();
    const stored = crypto.createHash("sha256").update(mac("Client Key")).digest("base64");
    const verifier = "SCRAM-SHA-256$4096:"+salt.toString("base64")+"$"+stored+":"+mac("Server Key").toString("base64");
    console.log("CREATE ROLE roadbook_preview_runtime LOGIN PASSWORD "+String.fromCharCode(39)+verifier+String.fromCharCode(39)+";");
  ' | sql
  {
    cat <<'SQL'
BEGIN;
CREATE ROLE roadbook_preview_owner NOLOGIN;
ALTER DATABASE roadbook_preview OWNER TO roadbook_preview_owner;
REVOKE ALL ON DATABASE roadbook_preview FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE roadbook_preview TO roadbook_preview_runtime;
SET LOCAL ROLE roadbook_preview_owner;
SQL
    sed '/^BEGIN;/d;/^COMMIT;/d' baseline.sql enable-route-planning.sql grant-route-planning.sql
    cat <<'SQL'
GRANT USAGE ON SCHEMA identity TO roadbook_preview_runtime;
GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA identity TO roadbook_preview_runtime;
COMMIT;
SQL
  } | sql
  [[ $(sql -c "SELECT count(*) FROM pg_tables WHERE schemaname IN ('identity','planning','platform') AND tableowner='roadbook_preview_owner' AND NOT has_schema_privilege('roadbook_preview_runtime',schemaname,'CREATE') AND NOT has_table_privilege('roadbook_preview_runtime',format('%I.%I',schemaname,tablename),'DELETE,TRUNCATE')") == 11 ]]
}
ready() {
  docker exec "$app" node -e 'fetch("http://127.0.0.1:3001/api/health/ready",{headers:{"x-roadbook-health-key":process.env.HEALTH_GATEWAY_KEY},signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'
}
compose config --quiet
case "${1:-}" in
  destroy) destroy; exit 0 ;;
  run) shift; [[ $# -gt 0 ]] || exit 2 ;;
  *) echo '用法：preview-session.sh run 验证命令 [参数...] 或 preview-session.sh destroy'; exit 2 ;;
esac
for f in baseline.sql enable-route-planning.sql grant-route-planning.sql; do test -s "$f"; done
# 空闲量覆盖预发 640 MiB 和额外 512 MiB 安全余量。
awk '/^MemAvailable:/ {ok=($2 >= 1152*1024)} END {exit !ok}' /proc/meminfo || { echo '可用内存不足，暂缓预发'; exit 1; }
[[ -z $(docker ps -aq --filter label=com.docker.compose.project="$project") ]]
[[ -z $(docker volume ls -q --filter label=com.docker.compose.project="$project") ]]
for v in "${volumes[@]}"; do
  if docker volume inspect "$v" >/dev/null 2>&1; then echo '检测到既有卷，拒绝覆盖'; exit 1; fi
done
trap 'exit 1' HUP INT TERM
trap 'status=$?; trap - EXIT; destroy; exit "$status"' EXIT
compose up -d --pull never --wait --wait-timeout 75 postgres redis
initialize
compose up -d --no-deps --pull never backend
for i in {1..30}; do
  if ready; then
    echo '空库初始化及预发核心就绪检查通过'
    "$@" 9>&-
    exit 0
  fi
  sleep 1
done
echo '预发核心就绪检查失败'
exit 1
