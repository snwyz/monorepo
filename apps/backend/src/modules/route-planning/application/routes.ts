import { purgeSharedLegs } from "../infrastructure/shared-leg-cache";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { check, conflict, hash, missing, parseRoute, RouteError, uuid, version } from "../domain/route";
import { commit, owned, shared, readContent, remove, replay, revoke, publish, save, type Actor, type Receipt } from "../infrastructure/route-repository";

export interface Context {
  db: Pool; namespace?: string; tokenFor: (id: string) => string; actor: Actor | null;
}
export async function routes(ctx: Context, request: Request, body: Record<string, unknown>) {
  const { actor, db, tokenFor } = ctx;
  const { pathname, searchParams } = new URL(request.url);
  const [root, id, action, extra] = pathname.slice(5).split("/");
  const method = request.method;
  const token = request.headers.get("x-route-share") ?? "";
  if (!actor) throw new RouteError(401, "请先登录");
  if (extra !== undefined) throw missing();
  const fork = root === "shared-routes" && id === "fork" && !action && method === "POST";
  if (root === "shared-routes") {
    if (!/^[a-f0-9]{64}$/.test(token)) throw missing();
    if (!id && method === "GET") {
      const row = await shared(db, token);
      const content = await readContent(db, row);
      // 分享只能得到这版的内容，不能发现作者、内部对象键和其他历史版本。
      return { content, version: row.version, allowFork: row.allow_fork };
    }
    if (!fork) throw missing();
  }
  const user = actor.id;
  if (!fork && id && !uuid.test(id)) throw missing();
  const plans = root === "route-plans";
  if (method === "GET" && plans) {
    const cursor = searchParams.get("before");
    if (!id) {
      const [stamp, lastId] = (cursor ?? "").split("|");
      if (cursor) check(uuid.test(lastId ?? "") && /^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/.test(stamp) && Number.isFinite(Date.parse(stamp)));
      const { rows } = await db.query(`SELECT id,name,version::float8 AS version,to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "updatedAt"
        FROM planning.planning_route_plan WHERE owner_id=$1 AND deleted_at IS NULL
        AND ($2::timestamptz IS NULL OR (updated_at,id)<($2::timestamptz,$3::uuid))
        ORDER BY updated_at DESC,id DESC LIMIT 51`, [user, stamp || null, lastId ?? null]);
      return { plans: rows.slice(0,50), before: rows.length > 50 ? rows[49].updatedAt + "|" + rows[49].id : null };
    }
    const row = await owned(db, user, id);
    if (action === "revisions") {
      // 复合外键保证版本与方案同属一人。单独检查归属，按原始 bigint 版本列反向分页。
      const { rows } = await db.query(`SELECT r.version::float8 AS version,r.created_at AS "createdAt",r.snapshot->>'name' AS name
        FROM planning.planning_route_revision r
        WHERE r.plan_id=$1 AND r.version<$3
          AND EXISTS (
            SELECT 1 FROM planning.planning_route_plan p
            WHERE p.id=$1 AND p.owner_id=$2 AND p.deleted_at IS NULL
          )
        ORDER BY r.version DESC LIMIT 51`, [id,user,cursor ? version(Number(cursor)) : row.version + 1]);
      return { revisions: rows.slice(0,50), before: rows.length > 50 ? rows[49].version : null };
    }
    if (action === "shares") {
      if (cursor) check(uuid.test(cursor));
      const { rows } = await db.query(`SELECT s.id,r.version::float8 AS version,s.created_at AS "createdAt",s.allow_fork AS "allowFork"
        FROM planning.planning_route_share s JOIN planning.planning_route_revision r ON s.revision_id=r.id
        WHERE s.plan_id=$1 AND s.owner_id=$2 AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>now())
        AND ($3::uuid IS NULL OR s.id < $3)
        ORDER BY s.id DESC LIMIT 51`, [id,user,cursor || null]);
      return { shares: rows.slice(0,50), before: rows.length > 50 ? rows[49].id : null };
    }
    if (action) throw missing();
    return { id, version: row.version, content: await readContent(db, row) };
  }
  const create = plans && !id && method === "POST";
  const update = plans && id && !action && method === "PUT";
  const deletion = plans && id && !action && method === "DELETE";
  const share = plans && id && action === "shares" && method === "POST";
  const restore = plans && id && action === "restore" && method === "POST";
  const cancel = root === "route-shares" && id && !action && method === "DELETE";
  if (!(create || update || deletion || share || restore || cancel || fork)) throw missing();
  const key = request.headers.get("idempotency-key") ?? "";
  check(uuid.test(key));
  const name = fork ? "fork" : cancel ? "revoke" : share ? "share" : restore ? "restore" : create ? "create" : update ? "update" : "delete";
  const op = { actor, key, name, digest: hash(JSON.stringify([pathname, token, body])) };
  const present = (r: Receipt) => r.shareId ? { ...r, token: tokenFor(r.shareId) } : r;
  const receipt = await replay(db, op);
  if (cancel || deletion) {
    const result = receipt ?? await commit(db, op, tx => cancel ? revoke(tx,user,id) : remove(tx,user,id,version(body.baseVersion)));
    // 仅在提交后回收。撤销一个链接时保留同修订其他有效分享。清理失败不得改变已提交回执。
    if (ctx.namespace) {
      try {
        if (deletion) await purgeSharedLegs(ctx.namespace, result.id);
        else {
          const { rows } = await db.query(`SELECT s.revision_id FROM planning.planning_route_share s
            WHERE s.id=$1 AND s.owner_id=$2 AND s.revoked_at IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM planning.planning_route_share a WHERE a.plan_id=s.plan_id AND a.revision_id=s.revision_id
                AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at>clock_timestamp()))`,[id,user]);
          if (rows[0]) await purgeSharedLegs(ctx.namespace,result.id,rows[0].revision_id);
        }
      } catch { console.warn("路线缓存清理失败，已撤权，等待自动过期"); }
    }
    return result;
  }
  if (receipt) return present(receipt);
  const base = create || fork ? null : version(body.baseVersion);
  if (share) {
    check(typeof body.allowFork === "boolean");
    return present(await commit(db, op, tx => publish(tx, user, id, base!, body.allowFork === true, tokenFor)));
  }
  if (base !== null && (await owned(db, user, id)).version !== base) throw conflict();
  const source = fork ? await shared(db, token) : restore ? await owned(db, user, id, version(body.version)) : null;
  if (fork && !source?.allow_fork) throw new RouteError(403, "该链接仅允许查看");
  const content = source ? await readContent(db, source) : parseRoute(body.content);
  const target = base === null ? randomUUID() : id;
  return commit(db, op, async tx => {
    const locked = fork ? await shared(tx, token, true) : undefined;
    if (locked && locked.revision_id !== source?.revision_id) throw missing();
    return save(tx, user, target, base, content, locked, Boolean(restore));
  });
}
