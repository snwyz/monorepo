import { isIP } from "node:net";

const responseHeaders = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
const unavailable = () => Response.json({ error: "unavailable", message: "登录服务暂时不可用，请稍后重试。" }, { status: 503, headers: responseHeaders });
const allowed = { GET: ["context", "session"], POST: ["email/code", "email/verify", "google", "logout"] };

export function createAuthBackendProxy(env: NodeJS.ProcessEnv = process.env, transport: typeof fetch = fetch) {
  return async (request: Request, action: string): Promise<Response> => {
    if (!(allowed[request.method as keyof typeof allowed] ?? []).includes(action)) {
      return Response.json({ error: "not-found" }, { status: 404, headers: responseHeaders });
    }
    try {
      const local = env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname);
      const backend = new URL(env.AUTH_BACKEND_URL ?? (local ? "http://127.0.0.1:3001" : ""));
      const key = env.AUTH_GATEWAY_KEY ?? (local ? "3".repeat(64) : "");
      if (!/^[a-f0-9]{64}$/i.test(key) || backend.username || backend.password || backend.search || backend.hash || backend.pathname !== "/") return unavailable();
      if (backend.protocol !== "https:" && !(local && backend.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(backend.hostname))) return unavailable();
      // 生产只接受 Vercel 注入的来源头；其他部署入口需要独立受信适配。
      const ip = env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for")?.trim() : local ? "127.0.0.1" : undefined;
      if (!ip || !isIP(ip)) return unavailable();
      const headers = new Headers({ "x-roadbook-gateway-key": key, "x-roadbook-client-ip": ip });
      for (const name of ["cookie", "origin", "content-type", "x-auth-csrf", "sec-fetch-site"]) {
        const value = request.headers.get(name);
        if (value !== null) headers.set(name, value);
      }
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
    } catch { return unavailable(); }
  };
}
