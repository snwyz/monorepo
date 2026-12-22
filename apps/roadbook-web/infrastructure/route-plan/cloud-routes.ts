import type { DrivingRouteScope, WebMapProvider } from "@roadbook/map/web";
import type { RoutePlan } from "@/domain/route-planning/model";
import { isRouteShareCode } from "@/domain/route-planning/route-share-code";
import { authBrowserClient } from "@/infrastructure/identity-access/auth-browser-client";

export type Content = Pick<RoutePlan, "name" | "controlPoints" | "strategy" | "legTravelModes"> & {
  provider: WebMapProvider; scope: DrivingRouteScope;
};
export interface Saved { id: string; version: number; content: Content }
export interface Preview { version: number; content: Content; allowFork: boolean; sharerAlias?: string }
export interface Summary { id: string; name: string; version: number; updatedAt: string }
export interface HistoryEntry { name: string; version: number; createdAt: string }
export interface Link { id: string; version: number; allowFork: boolean; createdAt: string }
export interface Result { id: string; version: number; token?: string; shareId?: string }

export class CloudRouteError extends Error {
  constructor(message: string, readonly status: number, readonly retryAt?: number) { super(message); }
}

export function cloudClient(actor: string | undefined, token: string | null) {
  const pending = new Map<string,string>();
  let retryAt = 0;
  async function request<T>(path: string, method = "GET", body?: object, requestKey?: string): Promise<T> {
    if (retryAt > Date.now()) throw new CloudRouteError("请求频繁，请稍后重试", 429, retryAt);
    const headers = new Headers();
    if (actor) headers.set("X-Route-Actor", actor);
    if (path.startsWith("shared-routes")) {
      if (!isRouteShareCode(token)) throw new Error("分享链接无效");
      headers.set("X-Route-Share", token);
    }
    const payload = JSON.stringify(body);
    const identity = JSON.stringify([path,method,payload]);
    if (method !== "GET") {
      if (!actor) throw new Error("请先登录");
      const { csrf } = await authBrowserClient.context();
      headers.set("X-Auth-CSRF", csrf);
      headers.set("Content-Type", "application/json");
      const key = requestKey ?? pending.get(identity) ?? crypto.randomUUID();
      if (!requestKey) pending.set(identity, key);
      headers.set("Idempotency-Key", key);
    }
    const response = await fetch("/api/" + path, { method, headers, body: payload, credentials: "same-origin",
      cache: "no-store", referrerPolicy: "no-referrer", redirect: "error", signal: AbortSignal.timeout(18000) });
    if (response.status === 429) {
      const seconds = Number(response.headers.get("Retry-After"));
      if (Number.isFinite(seconds) && seconds > 0) retryAt = Date.now() + seconds * 1000;
    }
    if (response.status === 401 && actor && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("roadbook-session-expired", { detail: actor }));
    }
    if (response.status === 429) throw new CloudRouteError("请求频繁，请稍后重试", 429, retryAt);
    const data = await response.json();
    if (!response.ok) throw new CloudRouteError(data.message ?? "云端请求失败，请重试", response.status);
    pending.delete(identity);
    return data;
  }
  return {
    preview: () => request<Preview>("shared-routes"),
    fork: () => request<Result>("shared-routes/fork", "POST", {}),
    list: (before = "") => request<{plans: Summary[]; before: string | null}>("route-plans?before=" + encodeURIComponent(before)),
    open: (id: string) => request<Saved>("route-plans/" + id),
    save: (id: string, baseVersion: number, content: Content, requestKey?: string) => baseVersion
      ? request<Result>("route-plans/" + id, "PUT", { baseVersion, content }, requestKey)
      : request<Result>("route-plans", "POST", { content }, requestKey),
    remove: (id: string, baseVersion: number) => request<Result>("route-plans/" + id, "DELETE", { baseVersion }),
    history: (id: string, before = 0) => request<{revisions: HistoryEntry[]; before: number | null}>("route-plans/" + id + "/revisions?before=" + (before || "")),
    restore: (id: string, baseVersion: number, version: number) => request<Result>("route-plans/" + id + "/restore", "POST", { baseVersion, version }),
    links: (id: string, before = "") => request<{shares: Link[]; before: string | null}>("route-plans/" + id + "/shares?before=" + before),
    share: (id: string, baseVersion: number) => request<Result>("route-plans/" + id + "/shares", "POST", { baseVersion, allowFork: true }),
    revoke: (id: string) => request<Result>("route-shares/" + id, "DELETE", {}),
  };
}
