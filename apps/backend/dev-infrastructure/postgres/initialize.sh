#!/bin/sh
# 只在全新空卷执行；直接创建当前基线，没有历史升级或数据导入。
set -eu
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set=ON_ERROR_STOP=1 \
  --set=owner_password="$LOCAL_POSTGRES_OWNER_PASSWORD" \
  --set=runtime_password="$LOCAL_POSTGRES_RUNTIME_PASSWORD" <<'SQL'
BEGIN;
CREATE ROLE roadbook_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD :'owner_password';
CREATE ROLE roadbook_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION PASSWORD :'runtime_password';
ALTER DATABASE roadbook_dev OWNER TO roadbook_owner;
REVOKE ALL ON DATABASE roadbook_dev FROM PUBLIC;
GRANT CONNECT ON DATABASE roadbook_dev TO roadbook_owner, roadbook_runtime;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER ROLE roadbook_runtime SET search_path = pg_catalog, identity;
COMMIT;
SET ROLE roadbook_owner;
\i /opt/roadbook/baseline.sql
BEGIN;
GRANT USAGE ON SCHEMA identity TO roadbook_runtime;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA identity TO roadbook_runtime;
COMMIT;
SQL
