import type { PoolClient } from "pg";
import { parseRoute, uuid, RouteError, hash, owned, save } from "./backend";
import { type Edit, type Point, type Change, statuses, strategies, modes } from "../src/contracts";
import { ensure } from "./validation";
import { revokeDevice } from "./login-devices";
import { points } from "./planning";

function current(ok: unknown): asserts ok {
  if (!ok) throw new RouteError(409, "记录已更新或不可编辑，请刷新后重试");
}

export function content(snapshot: Record<string, unknown>, values: Edit["values"]) {
  const list = values.points;
  ensure(Array.isArray(list) && list.length >= 2 && list.length <= 20, "路线需有 2 到 20 个控制点");
  const legs: Record<string, string> = {};
  for (const [i, p] of list.entries()) {
    ensure(p && typeof p.mode === "string" && Object.hasOwn(modes, p.mode), "路段交通方式无效");
    legs[p.id + ":" + list[(i + 1) % list.length]?.id] = p.mode;
  }
  return parseRoute({
    ...snapshot,
    name: values.name,
    strategy: values.strategy,
    controlPoints: list,
    legTravelModes: legs,
  });
}

function pointInfo(p?: Point) {
  return p
    ? [p.name, p.address, p.latitude + ", " + p.longitude, modes[p.mode]].filter(Boolean).join(" · ")
    : "无";
}

export async function editRecord(db: PoolClient, edit: Edit, key: string, commit: boolean) {
  ensure(edit && typeof edit.id === "string" && uuid.test(edit.id) && uuid.test(key));
  const { id, values: v, stamp, entity } = edit;
  ensure(v && typeof v === "object" && typeof stamp === "string");
  const changes: Change[] = [];
  const add = (field: string, before: string, after: string) => {
    if (before !== after) changes.push({ field, before, after });
  };
  const lock = commit ? " FOR UPDATE" : "";
  let owner: string, version: number | undefined;
  if (entity === "device") {
    owner = id;
    changes.push(await revokeDevice(db, id, stamp, commit));
  } else if (entity === "user") {
    const {
      rows: [row],
    } = await db.query(
      `SELECT display_name AS name,status,xmin::text stamp FROM identity.identity_user WHERE id=$1` + lock,
      [id],
    );
    current(row && row.stamp === stamp && ["active", "suspended"].includes(row.status));
    ensure(v.status === "active" || v.status === "suspended");
    ensure(
      typeof v.name === "string" && v.name.trim() && v.name.length <= 100 && !/[\p{Cc}\p{Cf}@]/u.test(v.name),
      "昵称需为 1 到 100 字，不能含邮箱或控制字符",
    );
    ensure(!row.name.includes("@"), "昵称包含邮箱，请单独处理");
    owner = id;
    add("昵称", row.name, v.name.trim());
    add("账号状态", statuses[row.status as "active" | "suspended"], statuses[v.status]);
    if (row.status !== v.status && v.status === "suspended")
      add("登录会话", "当前有效会话", "全部撤销，重新启用后需登录");
    if (commit && changes.length) {
      await db.query(
        "UPDATE identity.identity_user SET display_name=$2,status=$3,updated_at=clock_timestamp() WHERE id=$1",
        [id, v.name.trim(), v.status],
      );
      if (v.status === "suspended")
        await db.query(
          "UPDATE identity.identity_auth_session SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL",
          [id],
        );
    }
  } else if (entity === "plan") {
    const {
      rows: [row],
    } = await db.query(
      `SELECT owner_id,version::text stamp FROM planning.planning_route_plan WHERE id=$1 AND deleted_at IS NULL` +
        lock,
      [id],
    );
    current(row && row.stamp === stamp);
    owner = row.owner_id;
    const base = await owned(db, owner, id);
    const old = await points(db, id, base.version);
    const route = content(base.snapshot, v);
    add("路线名称", String(base.snapshot.name), route.name);
    add("规划策略", strategies[String(base.snapshot.strategy)], strategies[route.strategy]);
    const updated = route.controlPoints.map((p, i) => ({ ...p, mode: v.points![i].mode }));
    for (let i = 0; i < Math.max(old.length, updated.length); i++)
      add("控制点 " + (i + 1), pointInfo(old[i]), pointInfo(updated[i]));
    if (commit && changes.length) version = (await save(db, owner, id, base.version, route)).version;
  } else if (entity === "share") {
    const {
      rows: [row],
    } = await db.query(
      `SELECT s.owner_id,s.xmin::text stamp,s.allow_fork,s.expires_at,
      has_column_privilege('planning.planning_route_share','allow_fork','UPDATE') AND
      has_column_privilege('planning.planning_route_share','expires_at','UPDATE') AS editable
      FROM planning.planning_route_share s JOIN planning.planning_route_plan p ON p.id=s.plan_id
      JOIN identity.identity_user u ON u.id=s.owner_id WHERE s.id=$1 AND p.deleted_at IS NULL AND u.status='active'
      AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>clock_timestamp())${commit ? " FOR UPDATE OF s" : ""}`,
      [id],
    );
    current(row && row.stamp === stamp);
    if (!row.editable) throw new RouteError(403, "当前角色缺少分享编辑权限");
    owner = row.owner_id;
    ensure(typeof v.copy === "boolean");
    ensure(
      v.expires === null ||
        (typeof v.expires === "string" &&
          Date.parse(v.expires) > Date.now() &&
          new Date(v.expires).toISOString() === v.expires),
      "有效期必须晚于当前时间",
    );
    add("允许复制", row.allow_fork ? "是" : "否", v.copy ? "是" : "否");
    const date = (x: Date | null) =>
      x ? x.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) + "（北京）" : "永久";
    add("有效期", date(row.expires_at), date(v.expires ? new Date(v.expires) : null));
    if (commit && changes.length)
      await db.query(
        `UPDATE planning.planning_route_share SET allow_fork=$2,
      expires_at=CASE WHEN $4 THEN expires_at ELSE $3::timestamptz END WHERE id=$1`,
        [id, v.copy, v.expires, (row.expires_at?.toISOString() ?? null) === v.expires],
      );
  } else throw new RouteError(400, "不支持此操作");
  ensure(changes.length, "没有可保存的变更");
  if (commit) {
    await db.query(
      `INSERT INTO platform.platform_idempotency_record
      (actor_id,operation,idempotency_key,request_hash,result_ref,expires_at)
      VALUES($1,$2,$3,$4,$5,now()+interval '24 hours')`,
      [owner, "admin." + entity, key, hash(JSON.stringify(edit)), { id, version }],
    );
  }
  return { changes };
}
