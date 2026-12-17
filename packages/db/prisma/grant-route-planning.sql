-- 仅供结构管理员通过 psql 显式指定对应环境的 runtime_role 后运行。禁止授予表所有者或 Web 角色。
BEGIN;
GRANT USAGE ON SCHEMA planning,platform TO :"runtime_role";
GRANT SELECT,INSERT ON planning.planning_route_plan,planning.planning_control_point,
  planning.planning_route_revision,planning.planning_route_share,
  platform.platform_idempotency_record TO :"runtime_role";
GRANT UPDATE(name,strategy,version,updated_at,deleted_at) ON planning.planning_route_plan TO :"runtime_role";
GRANT UPDATE(revoked_at) ON planning.planning_route_share TO :"runtime_role";
COMMIT;
