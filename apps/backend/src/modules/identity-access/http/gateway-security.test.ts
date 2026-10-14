import { describe, expect, it, vi } from "vitest";
import { requireAuthGateway } from "./gateway-security";
import { createAuthHttpHandler } from "./auth-http-handler";
const env = { AUTH_GATEWAY_KEY: "3".repeat(64) };
describe("后端网关信任边界", () => {
  it("缺少网关凭据不能凭伪造代理头取得可信IP", () => {
    const request = new Request("http://backend/api/auth/session", { headers: { "x-roadbook-client-ip": "1.2.3.4", "x-vercel-forwarded-for": "1.2.3.4", "x-forwarded-for": "1.2.3.4" } });
    expect(() => requireAuthGateway(request, env)).toThrow("forbidden");
  });
  it("认证网关后只接收单个有效IP", () => {
    const headers = { "x-roadbook-gateway-key": env.AUTH_GATEWAY_KEY, "x-roadbook-client-ip": "1.2.3.4" };
    expect(requireAuthGateway(new Request("http://backend", { headers }), env)).toBe("1.2.3.4");
    headers["x-roadbook-client-ip"] = "1.2.3.4, 5.6.7.8";
    expect(() => requireAuthGateway(new Request("http://backend", { headers }), env)).toThrow();
  });
  it("认证网关失败不初始化数据库或调用供应商", async () => {
    const runtime = vi.fn();
    const handler = createAuthHttpHandler(runtime, request => requireAuthGateway(request, env));
    expect((await handler(new Request("http://backend/api/auth/context"), "context")).status).toBe(403);
    expect(runtime).not.toHaveBeenCalled();
  });
});
