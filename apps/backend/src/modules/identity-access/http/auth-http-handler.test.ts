import { describe, expect, it, vi } from "vitest";
import { createAuthHttpHandler } from "./auth-http-handler";
import { createIdentityCryptography } from "../infrastructure/cryptography";
import { issueBrowserContext } from "./http-security";
import type { AuthenticationRuntime } from "../infrastructure/create-authentication-runtime";
import { AuthError } from "../domain/model";

function fixture() {
  const crypto = createIdentityCryptography("1".repeat(64), "2".repeat(64));
  const browser = issueBrowserContext(crypto);
  const service = { verifyEmail: vi.fn().mockResolvedValue({ token: "a".repeat(43), account: { id: "user", displayName: "旅行者" }, expiresAt: new Date(Date.now() + 300000) }), verifyGoogle: vi.fn(), sendEmail: vi.fn(), getAccount: vi.fn(), logout: vi.fn() };
  const runtime = { config: { origin: "https://qqmap.app", secureCookies: true, googleClientId: "client", mail: { enabled: true } }, crypto, limiter: { consume: vi.fn() }, service } as unknown as AuthenticationRuntime;
  const handle = createAuthHttpHandler(async () => runtime, () => "test-ip");
  const request = (headers: Record<string, string> = {}) => new Request("https://qqmap.app/api/auth/email/verify", { method: "POST", headers: { origin: "https://qqmap.app", "Content-Type": "application/json", cookie: `__Host-rb_login=${browser}`, "x-auth-csrf": crypto.digest("csrf", browser), ...headers }, body: JSON.stringify({ challengeId: "challenge", code: "123456" }) });
  return { handle, service, request };
}
describe("登录响应与 Cookie", () => {
  it("只在认证事务成功后下发 HttpOnly 会话，响应没有令牌或成功提示字段", async () => {
    const f = fixture(); const response = await f.handle(f.request(), "email/verify");
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Lax");
    expect(response.headers.get("set-cookie")).toContain("Secure");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ account: { id: "user", displayName: "旅行者" } });
  });
  it("CSRF 或跨站请求不会触发认证/发信", async () => {
    const f = fixture();
    expect((await f.handle(f.request({ "x-auth-csrf": "wrong" }), "email/verify")).status).toBe(400);
    expect((await f.handle(f.request({ origin: "https://evil.example" }), "email/verify")).status).toBe(403);
    expect(f.service.verifyEmail).not.toHaveBeenCalled();
  });
  it("错误和限流不设置会话 Cookie，保留 Retry-After", async () => {
    const f = fixture(); f.service.verifyEmail.mockRejectedValue(new AuthError("rate-limited", 60));
    const response = await f.handle(f.request(), "email/verify");
    expect(response.status).toBe(429); expect(response.headers.get("retry-after")).toBe("60");
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});
