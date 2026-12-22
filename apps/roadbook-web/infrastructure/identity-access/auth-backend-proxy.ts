import { isIP } from "node:net";

const responseHeaders = { "Cache-Control": "private, no-store", Vary: "Cookie, X-Route-Share", "X-Content-Type-Options": "nosniff" };
type FailureStage = "configuration" | "trusted-client-ip" | "request" | "transport";
const transportCodes = new Set(["UND_ERR_CONNECT_TIMEOUT", "ECONNREFUSED", "ECONNRESET", "ENETUNREACH", "EHOSTUNREACH", "ETIMEDOUT", "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"]);
const unavailable = (stage: FailureStage, error?: unknown) => {
  const cause = error instanceof Error ? error.cause : undefined;
  const candidate = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
  const code = typeof candidate === "string" && transportCodes.has(candidate) ? candidate : error instanceof Error && error.name === "TimeoutError" ? "TIMEOUT" : "UNKNOWN";
  // 仅记录固定分类；禁止把原始异常、URL、来源 IP、Cookie 或凭据写入日志。
  console.warn("auth_backend_unavailable", { stage, code });
  return Response.json({ error: "unavailable", message: "登录服务暂时不可用，请稍后重试。" }, { status: 503, headers: responseHeaders });
};
const allowed = { GET: ["context", "session"], POST: ["email/code", "email/verify", "google", "logout"] };

export function createAuthBackendProxy(env: NodeJS.ProcessEnv = process.env, transport: typeof fetch = fetch) {
  return createProxy(false, env, transport);
}

export function createRouteBackendProxy(env: NodeJS.ProcessEnv = process.env, transport: typeof fetch = fetch) {
  const handle = createProxy(true, env, transport);
  return (request: Request) => handle(request, new URL(request.url).pathname.slice(5));
}

// 只允许地图代理在服务端构造缓存正文。此端点不在浏览器转发白名单中。
export function routeCacheGateway(original: Request, body: unknown) {
  const headers = new Headers({ "content-type": "application/json" });
  const sessions = (original.headers.get("cookie") ?? "").split(";")
    .map(value => value.trim()).filter(value => /^(?:__Host-)?rb_session=[a-zA-Z0-9_-]{43}$/.test(value));
  if (sessions.length) headers.set("cookie", sessions.join("; "));
  const ip = original.headers.get("x-vercel-forwarded-for");
  if (ip) headers.set("x-vercel-forwarded-for", ip);
  const internal = new Request(new URL("/api/internal/route-leg-cache", original.url), {
    method: "POST", headers, body: JSON.stringify(body), signal: original.signal,
  });
  return createProxy(true, process.env, fetch, true)(internal, "internal/route-leg-cache");
}

function createProxy(routes: boolean, env: NodeJS.ProcessEnv, transport: typeof fetch, cacheOnly = false) {
  return async (request: Request, action: string): Promise<Response> => {
    const routeAllowed = /^(route-plans(\/[a-f0-9-]{36}(\/(shares|revisions|restore))?)?|route-shares\/[a-f0-9-]{36}|shared-routes(\/fork)?)$/.test(action)
      && ["GET", "POST", "PUT", "DELETE"].includes(request.method);
    if (cacheOnly ? action !== "internal/route-leg-cache" : routes ? !routeAllowed : !(allowed[request.method as keyof typeof allowed] ?? []).includes(action)) {
      return Response.json({ error: "not-found" }, { status: 404, headers: responseHeaders });
    }
    let failureStage: FailureStage = "configuration";
    try {
      const local = env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname);
      const backend = new URL(env.AUTH_BACKEND_URL ?? (local ? "http://127.0.0.1:3001" : ""));
      const key = env.AUTH_GATEWAY_KEY ?? (local ? "3".repeat(64) : "");
      if (!/^[a-f0-9]{64}$/i.test(key) || backend.username || backend.password || backend.search || backend.hash || backend.pathname !== "/") return unavailable("configuration");
      if (backend.protocol !== "https:" && !(local && backend.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(backend.hostname))) return unavailable("configuration");
      // 生产只接受 Vercel 注入的来源头；其他部署入口需要独立受信适配。
      const ip = env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for")?.trim() : local ? "127.0.0.1" : undefined;
      if (!ip || !isIP(ip)) return unavailable("trusted-client-ip");
      const headers = new Headers({ "x-roadbook-gateway-key": key, "x-roadbook-client-ip": ip });
      const routeHeaders = routes ? ["idempotency-key", "x-route-share", "x-route-actor"] : [];
      if (!routes && (action === "email/verify" || action === "google")) {
        const agent = request.headers.get("user-agent");
        if (agent) headers.set("user-agent", agent.slice(0, 512));
      }
      for (const name of [...routeHeaders, "cookie", "origin", "content-type", "x-auth-csrf", "sec-fetch-site"]) {
        const value = request.headers.get(name);
        if (value !== null) headers.set(name, value);
      }
      failureStage = "request";
      let body: Uint8Array | undefined;
      if (request.method !== "GET") {
        const reader = request.body?.getReader();
        if (!reader) return Response.json({ error: "invalid-request" }, { status: 400, headers: responseHeaders });
        const chunks: Uint8Array[] = []; let length = 0;
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > (routes ? 4_000_000 : 12_288)) {
              await reader.cancel();
              return Response.json({ error: "invalid-request", ...(routes ? { message: "路线超过 4 MB，请减少路段后保存" } : {}) }, { status: 413, headers: responseHeaders });
            }
            chunks.push(value);
          }
          body = Buffer.concat(chunks);
        } finally { reader.releaseLock(); }
      }
      failureStage = "transport";
      const endpoint = new URL(routes ? `/api/${action}` : `/api/auth/${action}`, backend);
      const before = new URL(request.url).searchParams.get("before");
      if (routes && before) endpoint.searchParams.set("before", before);
      const upstream = await transport(endpoint, {
        method: request.method, headers, body: body as BodyInit | undefined, cache: "no-store", redirect: "error",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
      });
      const outgoing = new Headers(responseHeaders);
      for (const name of ["content-type", "retry-after"]) {
        const value = upstream.headers.get(name); if (value !== null) outgoing.set(name, value);
      }
      // Set-Cookie 逐条转发，不向脚本暴露令牌。
      if (!routes) for (const cookie of upstream.headers.getSetCookie()) outgoing.append("Set-Cookie", cookie);
      return new Response(upstream.body, { status: upstream.status, headers: outgoing });
    } catch (error) { return unavailable(failureStage, error); }
  };
}
