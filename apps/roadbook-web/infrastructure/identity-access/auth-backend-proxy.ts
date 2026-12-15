import { isIP } from "node:net";

const responseHeaders = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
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
const allowed = { GET: ["context", "session"], POST: ["email/code", "email/verify", "password/login", "password/register", "password/verify-reset", "password/reset", "google", "logout"] };

export function createAuthBackendProxy(env: NodeJS.ProcessEnv = process.env, transport: typeof fetch = fetch) {
  return async (request: Request, action: string): Promise<Response> => {
    if (!(allowed[request.method as keyof typeof allowed] ?? []).includes(action)) {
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
      for (const name of ["cookie", "origin", "content-type", "x-auth-csrf", "sec-fetch-site"]) {
        const value = request.headers.get(name);
        if (value !== null) headers.set(name, value);
      }
      failureStage = "request";
      let body: Uint8Array | undefined;
      if (request.method === "POST") {
        const reader = request.body?.getReader();
        if (!reader) return Response.json({ error: "invalid-request" }, { status: 400, headers: responseHeaders });
        const chunks: Uint8Array[] = []; let length = 0;
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > 12_288) {
              await reader.cancel();
              return Response.json({ error: "invalid-request" }, { status: 413, headers: responseHeaders });
            }
            chunks.push(value);
          }
          body = Buffer.concat(chunks);
        } finally { reader.releaseLock(); }
      }
      failureStage = "transport";
      const upstream = await transport(new URL(`/api/auth/${action}`, backend), {
        method: request.method, headers, body: body as BodyInit | undefined, cache: "no-store", redirect: "error",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
      });
      const outgoing = new Headers(responseHeaders);
      for (const name of ["content-type", "retry-after"]) {
        const value = upstream.headers.get(name); if (value !== null) outgoing.set(name, value);
      }
      // Set-Cookie 逐条转发，不向脚本暴露令牌。
      for (const cookie of upstream.headers.getSetCookie()) outgoing.append("Set-Cookie", cookie);
      return new Response(upstream.body, { status: upstream.status, headers: outgoing });
    } catch (error) { return unavailable(failureStage, error); }
  };
}
