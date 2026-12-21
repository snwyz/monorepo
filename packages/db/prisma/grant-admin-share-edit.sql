-- 可选权限变更。仅在相应环境获得单独授权后，由结构所有者通过 psql 指定 admin_role。
-- 若使用现有运行角色，使用该角色的全部程序都会新增这两列的修改权。不得授权给 PUBLIC。
BEGIN;
SET LOCAL lock_timeout = '3s';
GRANT UPDATE (allow_fork, expires_at) ON planning.planning_route_share TO :"admin_role";
COMMIT;
