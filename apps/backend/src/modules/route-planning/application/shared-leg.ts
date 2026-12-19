import type { Pool } from "pg";
import { check, missing, RouteError, uuid, type Route } from "../domain/route";
import { readContent, shared } from "../infrastructure/route-repository";
import { sharedLegCache } from "../infrastructure/shared-leg-cache";

export function matchLeg(content: Route, input: Record<string,unknown>) {
  const { provider, strategy, controlPoints: points, legTravelModes, scope } = content;
  if (input.provider !== provider) throw missing();
  const index = points.findIndex((p, i) => {
    if (i === points.length - 1 && scope !== "round-trip") return false;
    const next = points[(i + 1) % points.length];
    const mode = legTravelModes[p.id + ":" + next.id] ?? "driving";
    const policy = mode !== "driving" ? null : provider === "amap"
      ? strategy === "highway" ? "19" : "13"
      : strategy === "highway" ? undefined : "LEAST_TIME,AVOID_HIGHWAY";
    return policy !== undefined && input.policy === policy && input.mode === mode
      && input.from === p.latitude + "," + p.longitude && input.to === next.latitude + "," + next.longitude;
  });
  if (index < 0) throw missing();
  return index;
}

// 每次读、回填均以数据库的固定修订和撤销状态为准，不能由客户端指定缓存键。
export async function sharedLegRequest(db: Pool, namespace: string, input: Record<string,unknown>, viewer: string | null) {
  if (!viewer) throw new RouteError(401, "请先登录");
  const { token, lease, data } = input;
  check(typeof token === "string" && /^[a-f0-9]{64}$/.test(token));
  check(lease === undefined || (typeof lease === "string" && uuid.test(lease)));
  const row = await shared(db, token);
  const content = await readContent(db, row);
  const index = matchLeg(content, input);
  if (input.verifyOnly === true) return { status: "verified" };
  return sharedLegCache(namespace, { planId: row.plan_id, revisionId: row.revision_id, provider: content.provider, index }, lease, data);
}
