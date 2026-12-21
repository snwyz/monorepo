import { routeCacheGateway } from "@/infrastructure/identity-access/auth-backend-proxy";
import { isRouteShareCode } from "@/domain/route-planning/route-share-code";

interface Leg {
  provider: "amap" | "tencent";
  from: string; to: string; mode: string; policy: string | null;
}
type Entry = { status: "hit" | "miss" | "busy" | "bypass"; data?: unknown; ttlMs?: number; lease?: string };
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, X-Route-Share" };
const unavailable = (status: number) => Response.json({ message: "分享路线暂不可用" }, { status, headers });

// 仅缓存适配器渲染所需的首选路径和指标，剔除供应商原始附加信息。
function projection(provider: Leg["provider"], raw: unknown) {
  type Step = { road?: string; polyline?: string; road_name?: string; polyline_idx?: number[] };
  type Path = { distance?: unknown; duration?: unknown; traffic_lights?: unknown; traffic_light_count?: unknown;
    steps?: Step[]; polyline?: number[] };
  const value = raw as { status?: unknown; route?: { paths?: Path[] }; result?: { routes?: Path[] } };
  if (provider === "amap") {
    const p = value?.route?.paths?.[0];
    if (value?.status !== "1" || !p || !Array.isArray(p.steps) || !p.steps.some(s => s.polyline?.includes(";"))) return null;
    const { distance, duration, traffic_lights } = p;
    return { status: "1", route: { paths: [{ distance, duration, traffic_lights,
      steps: p.steps.map(({ road, polyline }) => ({ road, polyline })) }] } };
  }
  const p = value?.result?.routes?.[0];
  if (value?.status !== 0 || !p || !Array.isArray(p.polyline) || p.polyline.length < 4 ||
      p.polyline.length % 2 || !p.polyline.every(Number.isFinite)) return null;
  const { distance, duration, traffic_light_count, polyline } = p;
  return { status: 0, result: { routes: [{ distance, duration, traffic_light_count, polyline,
    steps: p.steps?.map(({ road_name, polyline_idx }) => ({ road_name, polyline_idx })) }] } };
}

export async function withSharedLeg(request: Request, leg: Leg, calculate: () => Promise<Response>): Promise<Response> {
  const token = request.headers.get("x-route-share");
  if (token === null) return calculate();
  if (!isRouteShareCode(token)) return unavailable(404);
  const query = { ...leg, token };
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, attempt * 150));
      if (request.signal.aborted) return unavailable(503);
      const lookup = await routeCacheGateway(request, query);
      if (!lookup.ok) return unavailable(lookup.status);
      const entry: Entry = await lookup.json();
      if (entry.status === "busy") continue;
      if (entry.status === "hit") {
        const data = projection(leg.provider, entry.data);
        const ttl = Math.max(0, Math.min(entry.ttlMs ?? 0, 1800000));
        return data ? Response.json(data, { headers: { ...headers, "X-Route-Cache-Ttl-Ms": String(ttl) } }) : unavailable(503);
      }
      if (entry.status !== "bypass" && !(entry.status === "miss" && entry.lease)) return unavailable(503);
      const response = await calculate();
      response.headers.set("X-Route-Cache-Ttl-Ms", "1800000");
      response.headers.set("Cache-Control","private, no-store");
      response.headers.set("Vary","Cookie, X-Route-Share");
      if (entry.lease) {
        let data = null;
        try {
          if (response.ok) data = projection(leg.provider, await response.clone().json());
          if (data && Buffer.byteLength(JSON.stringify(data)) > 524288) data = null;
        } catch { data = null; }
        const fill = await routeCacheGateway(request, { ...query, lease: entry.lease, data });
        if (!fill.ok) return unavailable(fill.status);
      } else {
        const check = await routeCacheGateway(request, { ...query, verifyOnly: true });
        if (!check.ok) return unavailable(check.status);
        if ((await check.json()).status !== "verified") return unavailable(503);
      }
      return response;
    }
    return unavailable(503);
  } catch { return unavailable(503); }
}
