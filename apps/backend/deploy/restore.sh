#!/usr/bin/env bash
# 仅隔离空库恢复，必须先取得实际恢复授权；不覆盖旧库，不清空数据。
set -euo pipefail
umask 077
: "${PGDATABASE:?缺少目标数据库}" "${RESTORE_DATABASE_CONFIRM:?必须再次输入目标库名}"
[[ "$PGDATABASE" == "$RESTORE_DATABASE_CONFIRM" ]] || { echo '目标库确认不匹配' >&2; exit 1; }
[[ $# == 1 && -f "$1" && -f "$1.sha256" ]] || { echo '需要加密备份及校验文件' >&2; exit 1; }
backup_dir="$(cd "$(dirname "$1")" && pwd)"
backup_name="$(basename "$1")"
(cd "$backup_dir" && sha256sum --check "$backup_name.sha256")
count="$(psql -X -v ON_ERROR_STOP=1 -Atc "SELECT count(*) FROM pg_namespace WHERE nspname NOT IN ('public','information_schema') AND nspname NOT LIKE 'pg_%'")"
objects="$(psql -X -v ON_ERROR_STOP=1 -Atc "SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace")"
routines="$(psql -X -v ON_ERROR_STOP=1 -Atc "SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace")"
[[ "$count" == 0 && "$objects" == 0 && "$routines" == 0 ]] || { echo '目标非空，拒绝恢复' >&2; exit 1; }
gpg --batch --decrypt "$backup_dir/$backup_name" | pg_restore --exit-on-error --single-transaction --no-owner --no-acl --dbname "$PGDATABASE"
# 使恢复出的旧会话与未完成挑战失效；业务入口此时必须保持关闭。
psql -X -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
UPDATE identity.identity_auth_session SET revoked_at = now() WHERE revoked_at IS NULL;
UPDATE identity.identity_email_challenge SET status = 'superseded' WHERE consumed_at IS NULL;
COMMIT;
SQL
printf '%s\n' '恢复已完成但禁止开放流量：须重放删除/撤权记录，重新授予运行权限，核对邮件预算，再独立验收。'
