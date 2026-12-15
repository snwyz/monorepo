import { AsyncLocalStorage } from "node:async_hooks";
import { isIP } from "node:net";
interface Context { request: Request; failure?: Response }
const contexts = new AsyncLocalStorage<Context>();
export class SupplierQuotaError extends Error {
  constructor() { super("外部服务额度检查未通过，请稍后重试"); }
}
// 请求上下文只承载可信入口和错误状态，不缓存放行结果。
export function withSupplierQuota<A extends [Request, ...unknown[]]>(handler: (...args: A) => Promise<Response>) {
  return (...args: A): Promise<Response> => contexts.run({ request: args[0] }, async () => {
    try { const response = await handler(...args); return contexts.getStore()!.failure ?? response; }
    catch (error) { if (contexts.getStore()!.failure) return contexts.getStore()!.failure!; throw error; }
  });
}
function trustedGateway(context: Context | undefined, env: NodeJS.ProcessEnv) {
  if (!context) throw new SupplierQuotaError();
  const url = new URL(env.SUPPLIER_BACKEND_URL ?? "");
  const key = env.SUPPLIER_GATEWAY_KEY ?? "";
  const local = env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(context.request.url).hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
    (url.protocol !== "https:" && !(local && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) || !/^[a-f0-9]{64}$/i.test(key) || key === env.AUTH_GATEWAY_KEY) throw new SupplierQuotaError();
  const ip = env.VERCEL === "1" ? context.request.headers.get("x-vercel-forwarded-for")?.trim() : local ? "127.0.0.1" : undefined;
  if (!ip || !isIP(ip)) throw new SupplierQuotaError();
  return { url, key, ip, request: context!.request };
}
export function isSupplierProtectionEnabled(env = process.env) { return env.NODE_ENV === "production" || env.SUPPLIER_QUOTA_ENABLED === "1"; }
export async function consumeSupplierQuota(supplier: "amap" | "tencent" | "tesla" | "elevation", transport: typeof fetch = fetch, env = process.env) {
  if (env.NODE_ENV !== "production" && env.SUPPLIER_QUOTA_ENABLED !== "1") return;
  const context = contexts.getStore();
  let status = 503; let retry = "5";
  try {
    const { url, key, ip, request } = trustedGateway(context, env);
    const response = await transport(new URL(`/api/supplier-usage/${supplier}`, url), {
      method: "POST", headers: { "x-roadbook-quota-key": key, "x-roadbook-client-ip": ip },
      redirect: "error", cache: "no-store", signal: AbortSignal.any([request.signal, AbortSignal.timeout(3000)]),
    });
    if (response.status === 204) {
      const token = response.headers.get("x-roadbook-quota-permit") ?? "";
      if (!/^[a-f0-9-]{36}$/.test(token)) throw new SupplierQuotaError();
      return { token, backend: url, key };
    }
    if (response.status === 429) { status = 429; const value = Number(response.headers.get("retry-after")); if (Number.isSafeInteger(value) && value > 0 && value <= 86400) retry = String(value); }
  } catch { /* 网络失败、无上下文或不可信入口均拒绝外呼。 */ }
  if (context) context.failure = Response.json({ error: status === 429 ? "rate-limited" : "unavailable", message: "外部服务暂不可用，请稍后重试" }, { status, headers: { "Cache-Control": "no-store", "Retry-After": retry } });
  throw new SupplierQuotaError();
}

export async function requestProtectedSupplier(supplier: "amap" | "tencent" | "tesla" | "elevation", operation: () => Promise<Response>) {
  const permit = await consumeSupplierQuota(supplier);
  const report = async (outcome: "success" | "failure") => {
    if (!permit) return;
    try {
      const response = await fetch(new URL(`/api/supplier-usage/${supplier}/outcome`, permit.backend), {
        method: "POST", headers: { "x-roadbook-quota-key": permit.key, "x-roadbook-quota-permit": permit.token, "x-roadbook-outcome": outcome },
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(1000),
      });
      if (!response.ok) throw new Error("结果回报失败");
    } catch { console.warn(JSON.stringify({ event: "supplier-outcome-unavailable", supplier })); }
  };
  let response: Response;
  try { response = await operation(); }
  catch (error) { await report("failure"); throw error; }
  await report(response.ok ? "success" : "failure");
  return response;
}

export async function requestSharedTeslaData(id?: string): Promise<{ payload: unknown; fetchedAt: string; stale: boolean }> {
  const context = contexts.getStore(); let status = 503; let retry = "5";
  try {
    const { url, key, ip, request } = trustedGateway(context, process.env);
    if (id !== undefined && !/^\d{1,12}$/.test(id)) throw new SupplierQuotaError();
    const response = await fetch(new URL(`/api/supplier-data/tesla/${id ? `details/${id}` : "directory"}`, url), {
      headers: { "x-roadbook-quota-key": key, "x-roadbook-client-ip": ip }, cache: "no-store", redirect: "error", signal: AbortSignal.any([request.signal, AbortSignal.timeout(20000)]),
    });
    if (response.ok) {
      const value = await response.json();
      if (typeof value.fetchedAt !== "string" || !Number.isFinite(Date.parse(value.fetchedAt)) || typeof value.stale !== "boolean") throw new SupplierQuotaError();
      return value;
    }
    status = response.status === 429 ? 429 : 503;
    const value = Number(response.headers.get("retry-after")); if (Number.isSafeInteger(value) && value > 0 && value <= 86400) retry = String(value);
  } catch { /* 不绕过后端共享缓存和额度访问供应商。 */ }
  if (context) context.failure = Response.json({ error: "unavailable", message: "超充服务暂不可用，请稍后重试" }, { status, headers: { "Cache-Control": "no-store", "Retry-After": retry } });
  throw new SupplierQuotaError();
}
