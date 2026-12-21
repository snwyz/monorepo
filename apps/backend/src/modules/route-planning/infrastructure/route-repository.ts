import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { check, conflict, hash, missing, parseRoute, RouteError, type Route } from "../domain/route";

export interface Actor { id: string; sessionHash: string }
export interface Receipt { id: string; version?: number; shareId?: string }
type Source = { plan_id: string; revision_id: string; version: number; allow_fork?: boolean };
type Stored = Source & { snapshot: Record<string, unknown> };
type Query = Pool | PoolClient;
export interface Operation { actor: Actor; key: string; name: string; digest: string }

export async function replay(db: Query, op: Operation): Promise<Receipt | null> {
  const result = await db.query(`SELECT request_hash,result_ref,expires_at>clock_timestamp() AS valid
    FROM platform.platform_idempotency_record WHERE actor_id=$1 AND operation=$2 AND idempotency_key=$3`,
    [op.actor.id, op.name, op.key]);
  const row = result.rows[0];
  if (row && (!row.valid || row.request_hash !== op.digest)) throw new RouteError(409, "操作标识已失效或重复使用");
  return row?.result_ref ?? null;
}
export async function commit(db: Pool, op: Operation, execute: (tx: PoolClient) => Promise<Receipt>) {
  const tx = await db.connect();
  try {
    await tx.query("BEGIN");
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [op.actor.id + op.name + op.key]);
    const session = await tx.query(`SELECT u.id FROM identity.identity_user u JOIN identity.identity_auth_session s ON s.user_id=u.id
      WHERE u.id=$1 AND u.status='active' AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
      FOR SHARE OF u,s`, [op.actor.id, op.actor.sessionHash]);
    if (!session.rowCount) throw new RouteError(401, "请重新登录");
    const previous = await replay(tx, op);
    const result = previous ?? await execute(tx);
    if (!previous) await tx.query(`INSERT INTO platform.platform_idempotency_record
      (actor_id,operation,idempotency_key,request_hash,result_ref,expires_at)
      VALUES ($1,$2,$3,$4,$5,now()+interval '24 hours')`, [op.actor.id, op.name, op.key, op.digest, result]);
    await tx.query("COMMIT");
    return result;
  } catch (error) {
    await tx.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { tx.release(); }
}
const projection = `r.plan_id,r.id AS revision_id,r.version::float8 AS version,r.snapshot`;
const revision = `JOIN planning.planning_route_plan p ON p.id=r.plan_id AND p.deleted_at IS NULL`;
export async function owned(db: Query, actor: string, id: string, v?: number, lock = false): Promise<Stored> {
  const { rows } = await db.query(`SELECT ${projection} FROM planning.planning_route_revision r ${revision}
    WHERE r.plan_id=$1 AND p.owner_id=$2 AND r.version=COALESCE($3::bigint,p.version)
    ${lock ? "FOR UPDATE OF p" : ""}`, [id, actor, v ?? null]);
  if (!rows[0]) throw missing();
  return rows[0];
}
export async function shared(db: Query, token: string, fork = false): Promise<Stored & { sharer_id: string }> {
  const { rows } = await db.query(`SELECT ${projection},s.allow_fork,s.owner_id AS sharer_id FROM planning.planning_route_share s
    JOIN planning.planning_route_revision r ON r.id=s.revision_id ${revision}
    JOIN identity.identity_user u ON u.id=p.owner_id AND u.status='active'
    WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>clock_timestamp())
    ${fork ? "FOR SHARE OF p,s,u" : ""}`, [hash(token)]);
  if (!rows[0]) throw missing();
  if (fork && !rows[0].allow_fork) throw new RouteError(403, "该链接仅允许查看");
  return rows[0];
}
export async function readContent(db: Query, row: Stored): Promise<Route> {
  const { rows } = await db.query(`SELECT point_id AS id,name,address,latitude::float8 AS latitude,
    longitude::float8 AS longitude,travel_mode_to_next AS mode FROM planning.planning_control_point
    WHERE plan_id=$1 AND version=$2 ORDER BY position`, [row.plan_id, row.version]);
  const legTravelModes: Record<string, string> = {};
  rows.forEach(({ id, mode }, i) => {
    if (mode !== "driving") legTravelModes[id + ":" + rows[(i + 1) % rows.length].id] = mode;
  });
  return parseRoute({ ...row.snapshot, controlPoints: rows, legTravelModes });
}

export async function save(tx: PoolClient, actor: string, id: string, base: number | null, input: Route,
  source?: Source, restore = false) {
  const version = (base ?? 0) + 1;
  const { name, strategy, provider, scope, controlPoints, legTravelModes } = input;
  if (base === null) {
    await tx.query(`INSERT INTO planning.planning_route_plan(id,owner_id,name,strategy,forked_from_plan_id,forked_from_revision_id)
      VALUES($1,$2,$3,$4,$5,$6)`, [id, actor, name, strategy, source?.plan_id, source?.revision_id]);
  } else {
    const updated = await tx.query(`UPDATE planning.planning_route_plan SET name=$3,strategy=$4,version=version+1,updated_at=clock_timestamp()
      WHERE id=$1 AND owner_id=$2 AND version=$5 AND deleted_at IS NULL`, [id, actor, name, strategy, base]);
    if (!updated.rowCount) throw conflict();
  }
  await tx.query(`INSERT INTO planning.planning_route_revision(id,plan_id,owner_id,version,snapshot,change_source)
    VALUES($1,$2,$3,$4,$5,$6)`, [randomUUID(), id, actor, version, { name, strategy, provider, scope }, source ? "fork" : restore ? "restore" : "user"]);
  const points = controlPoints.map((p, i) => ({ ...p, position: i,
    mode: legTravelModes[p.id + ":" + controlPoints[(i + 1) % controlPoints.length].id] ?? "driving" }));
  if (points.length) await tx.query(`INSERT INTO planning.planning_control_point
    (plan_id,version,point_id,position,name,address,latitude,longitude,travel_mode_to_next)
    SELECT $1,$2,id,position,name,address,latitude,longitude,mode FROM jsonb_to_recordset($3::jsonb)
      AS points(id text,position int,name text,address text,latitude numeric,longitude numeric,mode text)`,
    [id, version, JSON.stringify(points)]);
  return { id, version };
}
export async function remove(tx: PoolClient, actor: string, id: string, base: number) {
  const current = await owned(tx, actor, id, undefined, true);
  if (current.version !== base) throw conflict();
  await tx.query(`UPDATE planning.planning_route_plan SET deleted_at=now(),updated_at=now(),version=version+1 WHERE id=$1 AND owner_id=$2`, [id, actor]);
  await tx.query(`INSERT INTO planning.planning_route_revision(id,plan_id,owner_id,version,snapshot,change_source)
    VALUES($1,$2,$3,$4,'{}','deletion')`, [randomUUID(), id, actor, base + 1]);
  await tx.query("UPDATE planning.planning_route_share SET revoked_at=now() WHERE plan_id=$1 AND revoked_at IS NULL", [id]);
  return { id, version: base + 1 };
}
export async function publish(tx: PoolClient, actor: string, id: string, base: number, tokenFor: (id: string) => string) {
  const current = await owned(tx, actor, id, undefined, true);
  if (current.version !== base) throw conflict();
  check((await readContent(tx, current)).controlPoints.length >= 2);
  // 同一路线的发布已由上面的行锁串行化。旧的仅查看链接不改变权限。
  const { rows } = await tx.query(`SELECT id,token_hash FROM planning.planning_route_share
    WHERE plan_id=$1 AND owner_id=$2 AND revision_id=$3 AND allow_fork
      AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp())
    ORDER BY created_at DESC,id DESC LIMIT 1 FOR SHARE`, [id, actor, current.revision_id]);
  const existing = rows[0];
  if (existing && existing.token_hash === hash(tokenFor(existing.id))) {
    return { id, version: base, shareId: existing.id };
  }
  const shareId = randomUUID();
  await tx.query(`INSERT INTO planning.planning_route_share(id,plan_id,owner_id,revision_id,token_hash,allow_fork)
    VALUES($1,$2,$3,$4,$5,$6)`, [shareId, id, actor, current.revision_id, hash(tokenFor(shareId)), true]);
  return { id, version: base, shareId };
}
export async function revoke(tx: PoolClient, actor: string, shareId: string) {
  const { rows } = await tx.query(`UPDATE planning.planning_route_share SET revoked_at=COALESCE(revoked_at,now())
    WHERE id=$1 AND owner_id=$2 RETURNING plan_id`, [shareId, actor]);
  if (!rows[0]) throw missing();
  return { id: rows[0].plan_id };
}
