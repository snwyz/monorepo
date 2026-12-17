#!/usr/bin/env bash
# 仅演练：在无网络、无持久卷的临时 PostgreSQL 中恢复，不连接生产写入。
set -euo pipefail
umask 077
cd /var/lib/roadbook/production/backups
[[ $# == 1 && $1 =~ ^roadbook-[0-9]{8}T[0-9]{6}Z-[0-9]+\.dump\.gpg$ ]]
sha256sum -c "$1.sha256"
src=roadbook-production-postgres-1
img=$(docker inspect "$src" -f '{{.Config.Image}}')
test "${img:0:16}" = "postgres@sha256:"
name=roadbook-recovery-check-$$
docker run -d --rm --name "$name" --pull=never --network none --memory=384m --tmpfs /var/lib/postgresql/data:rw,size=192m --env POSTGRES_HOST_AUTH_METHOD=trust --env POSTGRES_DB=roadbook_production "$img" -c listen_addresses='' >/dev/null
trap 'docker stop -t 12 "$name" >/dev/null' EXIT
for n in {1..45}; do
  if docker exec "$name" sh -c 'test "$(cat /proc/1/comm)" = postgres && pg_isready -U postgres -q'; then break; fi
  sleep 1
done
run(){ docker exec -i "$name" psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d roadbook_production; }
echo 'CREATE ROLE roadbook_prod_owner NOLOGIN; CREATE ROLE roadbook_prod_runtime NOLOGIN; GRANT CREATE ON DATABASE roadbook_production TO roadbook_prod_owner;' | run
gpg --batch --no-symkey-cache --pinentry-mode loopback --passphrase-file /etc/roadbook/production/backup-passphrase --quiet -d "$1" | docker exec -i "$name" pg_restore -U postgres -d roadbook_production --role=roadbook_prod_owner --no-owner --no-privileges --exit-on-error --single-transaction
cd /opt/roadbook/production
{ echo 'REVOKE CREATE ON DATABASE roadbook_production FROM roadbook_prod_owner;'; cat privileges.sql; } | run
ddl(){ docker exec "$1" pg_dump -U "$2" --schema-only --no-owner --no-privileges -d roadbook_production | sed '/^\\restrict /d;/^\\unrestrict /d' | python3 -c '
import re,sys
# 仅归一化 pg_restore 产生的等价 varchar 枚举数组转换，保留枚举值、顺序和列等所有其他文本。
def norm2(m): return "ARRAY["+re.sub(r"\((\x27[a-z_]+\x27::character varying)\)::text",r"\1",m.group(1) or m.group(2))+"]"
print(re.sub(r"\(ARRAY\[((?:\x27[a-z_]+\x27::character varying,? ?)+)\]\)::text\[\]|ARRAY\[((?:\(\x27[a-z_]+\x27::character varying\)::text,? ?)+)\]",lambda m:norm2(m),sys.stdin.read()))
' | sha256sum; }
restored=$(ddl "$name" postgres)
original=$(ddl "$src" roadbook_prod_admin)
test "$restored" = "$original"
echo '结构校验一致'
run <verify.sql
run <<'SQL'
BEGIN;
UPDATE identity.identity_auth_session SET revoked_at = now() WHERE revoked_at IS NULL;
UPDATE identity.identity_email_challenge SET status='superseded' WHERE consumed_at IS NULL;
COMMIT;
BEGIN;
SET LOCAL ROLE roadbook_prod_runtime;
INSERT INTO identity.identity_email_budget(budget_day,reserved_count) VALUES (current_date,1) ON CONFLICT (budget_day) DO UPDATE SET reserved_count=identity.identity_email_budget.reserved_count+1;
SELECT count(*) FROM identity.identity_email_budget WHERE budget_day=current_date;
ROLLBACK;
SQL
echo '已在隔离副本中验证运行角色写入及回滚'
