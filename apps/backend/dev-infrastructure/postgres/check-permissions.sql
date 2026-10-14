-- 查询当前基线与权限；不读取账号资料。
SELECT current_database() = 'roadbook_dev' AS expected_database;
SELECT count(*) = 6 AS six_identity_tables FROM pg_tables WHERE schemaname = 'identity';
SELECT count(*) = 0 AS no_legacy_or_migration_tables FROM pg_tables WHERE schemaname = 'public';
SELECT NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AS restricted_runtime
FROM pg_roles WHERE rolname = 'roadbook_runtime';
SELECT c.relname,
  has_table_privilege('roadbook_runtime', c.oid, 'SELECT,INSERT,UPDATE') AS can_use,
  NOT has_table_privilege('roadbook_runtime', c.oid, 'DELETE') AS no_delete,
  c.relowner <> 'roadbook_runtime'::regrole AS not_owner
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'identity' AND c.relkind = 'r' ORDER BY c.relname;
