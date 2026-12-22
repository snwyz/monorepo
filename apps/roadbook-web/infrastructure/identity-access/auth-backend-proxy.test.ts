import { describe, expect, it, vi } from "vitest";
import { createAuthBackendProxy } from "./auth-backend-proxy";
const env = { NODE_ENV: "production" as const, VERCEL: "1", AUTH_BACKEND_URL: "https://backend.example.com", AUTH_GATEWAY_KEY: "3".repeat(64) };
describe("Web 认证转发", () => {
  it("覆盖浏览器伪造的网关/IP，仅传递必要头，逐条保留Cookie", async () => {
    const headers = new Headers({ "content-type": "application/json" });
    headers.append("Set-Cookie", "__Host-rb_session=opaque; Path=/; Secure; HttpOnly");
    headers.append("Set-Cookie", "__Host-rb_login=; Path=/; Max-Age=0; Secure; HttpOnly");
    const transport = vi.fn().mockResolvedValue(new Response('{"account":null}', { headers }));
    const request = new Request("https://qqmap.app/api/auth/session", { headers: { "x-vercel-forwarded-for": "5.6.7.8", "x-roadbook-client-ip": "1.2.3.4", "x-roadbook-gateway-key": "attacker", "x-forwarded-for": "9.9.9.9", cookie: "__Host-rb_session=opaque" } });
    const response = await createAuthBackendProxy(env, transport)(request, "session");
    const sent = transport.mock.calls[0][1].headers as Headers;
    expect(sent.get("x-roadbook-client-ip")).toBe("5.6.7.8");
    expect(sent.get("x-roadbook-gateway-key")).toBe(env.AUTH_GATEWAY_KEY);
    expect(sent.has("x-forwarded-for")).toBe(false);
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(await response.json()).toEqual({ account: null });
  });
  it("生产缺失可信来源、明文后端或未知路径时拒绝转发", async () => {
    const transport = vi.fn();
    const request = new Request("https://qqmap.app/api/auth/session");
    expect((await createAuthBackendProxy(env, transport)(request, "session")).status).toBe(503);
    expect((await createAuthBackendProxy({ ...env, AUTH_BACKEND_URL: "http://backend.example.com" }, transport)(request, "session")).status).toBe(503);
    expect((await createAuthBackendProxy(env, transport)(request, "../health")).status).toBe(404);
    expect(transport).not.toHaveBeenCalled();
  });
  it("限制真实正文长度，断连失败不发会话，保留429及Retry-After", async () => {
    const local = { NODE_ENV: "development" as const };
    const transport = vi.fn();
    const big = new Request("http://localhost/api/auth/email/code", { method: "POST", body: "x".repeat(12_289) });
    expect((await createAuthBackendProxy(local, transport)(big, "email/code")).status).toBe(413);
    expect(transport).not.toHaveBeenCalled();
    transport.mockRejectedValueOnce(new Error("连接失败"));
    const response = await createAuthBackendProxy(local, transport)(new Request("http://localhost/api/auth/session"), "session");
    expect(response.status).toBe(503); expect(response.headers.getSetCookie()).toEqual([]);
    transport.mockResolvedValueOnce(new Response('{"error":"rate-limited"}', { status: 429, headers: { "Retry-After": "60" } }));
    const limited = await createAuthBackendProxy(local, transport)(new Request("http://localhost/api/auth/session"), "session");
    expect(limited.status).toBe(429); expect(limited.headers.get("retry-after")).toBe("60");
  });
  it("转发失败仅记录固定分类，不记录异常中的凭据或请求信息", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const error = new Error("https://secret-user:secret-password@backend.example.com", { cause: { code: "UND_ERR_CONNECT_TIMEOUT", cookie: "private-cookie" } });
      const transport = vi.fn().mockRejectedValueOnce(error);
      const response = await createAuthBackendProxy({ NODE_ENV: "development" }, transport)(new Request("http://localhost/api/auth/session"), "session");
      expect(response.status).toBe(503);
      expect(warning.mock.calls).toEqual([["auth_backend_unavailable", { stage: "transport", code: "UND_ERR_CONNECT_TIMEOUT" }]]);
      warning.mockClear();
      transport.mockRejectedValueOnce(new Error("private-token", { cause: { code: "private-token" } }));
      await createAuthBackendProxy({ NODE_ENV: "development" }, transport)(new Request("http://localhost/api/auth/session"), "session");
      expect(warning.mock.calls).toEqual([["auth_backend_unavailable", { stage: "transport", code: "UNKNOWN" }]]);
    } finally { warning.mockRestore(); }
  });
});

it.each(["password/login", "password/register", "password/verify-reset", "password/reset"])("不转发已下线的 %s", async action => {
  const transport = vi.fn();
  const proxy = createAuthBackendProxy(env, transport);
  const result = await proxy(new Request("https://qqmap.app/", { method: "POST" }), action);
  expect(result.status).toBe(404);
  expect(transport).not.toHaveBeenCalled();
});

it.each(["email/code", "email/verify", "google", "logout"])("只转发已声明的 POST %s，保留 CSRF 和不可缓存策略", async action => {
  const transport = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  const proxy = createAuthBackendProxy(env, transport);
  const headers = { "user-agent": "test-agent", "x-vercel-forwarded-for": "127.0.0.1", "x-auth-csrf": "test-csrf", "content-type": "application/json" };
  const result = await proxy(new Request("https://qqmap.app/", { method: "POST", headers, body: "{}" }), action);
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toContain("no-store");
  const [url, options] = transport.mock.calls[0];
  expect(url.pathname).toBe(`/api/auth/${action}`);
  expect(options.headers.get("user-agent")).toBe(["google", "email/verify"].includes(action) ? "test-agent" : null);
  expect(options.headers.get("x-auth-csrf")).toBe("test-csrf");
  expect((await proxy(new Request("https://qqmap.app/"), action)).status).toBe(404);
  expect(transport).toHaveBeenCalledTimes(1);
});
