import type { DrivingRouteLeg, DrivingStrategy, MapCoordinate, RouteTravelMode } from "./web-types";
import { routePayloadBytes } from "./route-payload-size";

export const ROUTE_LEG_TTL_MS = 30 * 60_000;
type Entry = { leg: DrivingRouteLeg; expiresAt: number; bytes: number; planId: string };

// 工作区共用一个预算，按 UTF-8 序列化载荷计量；JS 堆、当前展示和 SDK 图层另计。
export class RouteLegCache {
  private readonly entries = new Map<string, Entry>();
  private bytes = 0;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly budget = 20 * 1024 * 1024, private readonly limit = 128) {}

  key(from: MapCoordinate & { id: string }, to: MapCoordinate & { id: string }, strategy: DrivingStrategy,
      mode: RouteTravelMode, provider = "", planId = "") {
    return JSON.stringify([provider, planId, from.id, from.latitude, from.longitude, to.id, to.latitude, to.longitude, mode, mode === "driving" ? strategy : null]);
  }
  private drop(key: string) {
    const old = this.entries.get(key);
    if (old) { this.entries.delete(key); this.bytes -= old.bytes; }
  }
  private sweep() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    const now = Date.now();
    let earliest = Infinity;
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.drop(key);
      else earliest = Math.min(earliest, entry.expiresAt);
    }
    if (earliest !== Infinity) this.timer = setTimeout(() => this.sweep(), earliest - now);
  }
  clear(planId?: string) {
    for (const [key, entry] of this.entries) if (planId === undefined || entry.planId === planId) this.drop(key);
    this.sweep();
  }
  get(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) { this.drop(key); return null; }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.leg;
  }
  put(key: string, leg: DrivingRouteLeg, planId = "", expiresAt = Date.now() + ROUTE_LEG_TTL_MS) {
    this.drop(key);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return;
    const bytes = routePayloadBytes(key, leg);
    if (bytes > this.budget) return;
    this.entries.set(key, { leg, expiresAt: Math.min(expiresAt, Date.now() + ROUTE_LEG_TTL_MS), bytes, planId });
    this.bytes += bytes;
    this.sweep();
    while (this.entries.size > this.limit || this.bytes > this.budget) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.drop(oldest.value);
    }
  }
}
export interface RouteCacheScope {
  planId: string;
  cache?: RouteLegCache;
  onDenied?: (status: number) => void;
  /** 分享页重新验证同一修订后才能传入，独立于私人路线缓存。 */
  sharedCache?: RouteLegCache;
  onProgress?: (legs: DrivingRouteLeg[]) => void;
}

// 用请求发起时间扣除整段往返延迟，禁止共享命中在浏览器重新获得完整 TTL。
export function sharedLegExpiry(response: Response, startedAt: number) {
  const ttl = Number(response.headers.get("x-route-cache-ttl-ms"));
  return startedAt + (Number.isFinite(ttl) && ttl > 0 ? Math.min(ttl, ROUTE_LEG_TTL_MS) : 0);
}
