-- 新建生产库或隔离恢复库后，由管理员执行。
REVOKE ALL ON DATABASE roadbook_production FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE roadbook_production TO roadbook_prod_runtime;
GRANT USAGE ON SCHEMA identity TO roadbook_prod_runtime;
GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA identity TO roadbook_prod_runtime;
