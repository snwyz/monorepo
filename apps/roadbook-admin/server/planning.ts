import type { PoolClient } from "pg";
import { pageSize, type Query, type Point } from "../src/contracts";
import { ensure } from "./validation";

const plans = `FROM planning.planning_route_plan p JOIN identity.identity_user u ON p.owner_id=u.id`;
const shares = `FROM planning.planning_route_share s
  JOIN planning.planning_route_plan p ON (p.id,p.owner_id)=(s.plan_id,s.owner_id)
  JOIN identity.identity_user u ON s.owner_id=u.id
  JOIN planning.planning_route_revision r ON (r.id,r.plan_id,r.owner_id)=(s.revision_id,s.plan_id,s.owner_id)`;
const owner = `u.id AS owner, CASE WHEN strpos(u.display_name,'@')>0 THEN '（昵称含邮箱）' ELSE u.display_name END AS "ownerName"`;
const planFields = `p.id,p.name,p.created_at AS created,p.updated_at AS updated,p.version::int,p.strategy,p.deleted_at AS deleted,
  p.version::text stamp,p.forked_from_plan_id IS NOT NULL AS forked,
  (SELECT count(*)::int FROM planning.planning_control_point c WHERE c.plan_id=p.id AND c.version=p.version) count`;
const shareFields = `s.id,p.id AS plan,coalesce(r.snapshot->>'name',p.name) AS name,r.version::int,
  s.allow_fork AS copy,s.expires_at AS expires,s.created_at AS created,s.xmin::text stamp,
  has_column_privilege('planning.planning_route_share','allow_fork','UPDATE') AND
  has_column_privilege('planning.planning_route_share','expires_at','UPDATE') AS editable,
  CASE WHEN s.revoked_at IS NOT NULL THEN '已撤销' WHEN p.deleted_at IS NOT NULL THEN '路线已删除'
    WHEN s.expires_at <= now() THEN '已过期' WHEN u.status<>'active' THEN '用户不可用' ELSE '有效' END AS state`;

export async function points(db: PoolClient, id: string, version: number): Promise<Point[]> {
  return (
    await db.query(
      `SELECT point_id AS id,name,address,latitude::float8,longitude::float8,travel_mode_to_next AS mode
    FROM planning.planning_control_point WHERE plan_id=$1 AND version=$2 ORDER BY position`,
      [id, version],
    )
  ).rows;
}

export async function planning(db: PoolClient, q: Query, offset: number) {
  if (q.action === "history") {
    const {
      rows: [revision],
    } = await db.query(
      `SELECT snapshot->>'name' AS name,snapshot->>'strategy' AS strategy,
      snapshot->>'scope' AS scope,snapshot->>'provider' AS provider FROM planning.planning_route_revision WHERE plan_id=$1 AND version=$2`,
      [q.id, q.version],
    );
    ensure(revision, "版本不存在");
    return { ...revision, points: await points(db, q.id!, q.version!) };
  }
  const shared = q.action === "shares" || q.action === "share";
  const alias = shared ? "s" : "p";
  const where = `WHERE ($1::uuid IS NULL OR u.id=$1) AND ($2::uuid IS NULL OR ${alias}.id=$2)
    AND ($3::text='' OR starts_with(${alias}.id::text,lower($3)) OR starts_with(u.id::text,lower($3))
    OR starts_with(p.id::text,lower($3)) OR strpos(lower(u.display_name),lower($3))>0
    OR strpos(lower(${shared ? "coalesce(r.snapshot->>'name',p.name)" : "p.name"}),lower($3))>0)`;
  const from = (shared ? shares : plans) + " " + where;
  const params = [q.owner ?? null, q.id ?? null, q.search?.trim() ?? ""];
  const {
    rows: [{ total }],
  } = await db.query("SELECT count(*)::int total " + from, params);
  const { rows } = await db.query(
    `SELECT ${owner},${shared ? shareFields : planFields} ${from}
    ORDER BY ${shared ? "s.created_at" : "p.updated_at"} DESC,${alias}.id LIMIT ${pageSize} OFFSET $4`,
    [...params, offset],
  );
  if (!q.id) return { rows, total };
  if (shared || !rows[0]) return rows[0] ?? null;
  const after = q.version ?? 0;
  ensure(Number.isSafeInteger(after) && after >= 0);
  const { rows: revisions } = await db.query(
    `SELECT version::int,created_at AS created,change_source AS source,snapshot->>'name' AS name,
    snapshot->>'scope' AS scope,snapshot->>'provider' AS provider FROM planning.planning_route_revision
    WHERE plan_id=$1 AND ($2::bigint=0 OR version<$2) ORDER BY version DESC LIMIT 20`,
    [q.id, after],
  );
  return {
    ...rows[0],
    scope: revisions[0]?.scope,
    provider: revisions[0]?.provider,
    points: await points(db, q.id, rows[0].version),
    revisions,
    historyCount: rows[0].version,
  };
}
