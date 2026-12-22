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
  const request = (headers: Record<string, string> = {}, body: object = { challengeId: "challenge", code: "123456" }) => new Request("https://qqmap.app/api/auth/email/verify", { method: "POST", headers: { origin: "https://qqmap.app", "Content-Type": "application/json", cookie: `__Host-rb_login=${browser}`, "x-auth-csrf": crypto.digest("csrf", browser), ...headers }, body: JSON.stringify(body) });
  return { handle, service, request, browser };
}
describe("登录响应与 Cookie", () => {
  it("成功登录续用签名设备标识，摘要隔离账号，伪造标识会轮换", async () => {
    const { handle, request, service, browser } = fixture();
    const ua = { "user-agent": "Mozilla/5.0 (Macintosh) Chrome/120.0 Safari/537.36" };
    const first = await handle(request(ua), "email/verify");
    const cookie = first.headers.getSetCookie().find(c => c.startsWith("__Host-rb_device="))!;
    expect(cookie).toContain("HttpOnly; SameSite=Lax; Max-Age=7776000; Secure");
    const pair = cookie.split(";")[0];
    const again = (value: string) => handle(request({ ...ua, cookie: `__Host-rb_login=${browser}; ${value}` }), "email/verify");
    await again(pair);
    await again(pair.replace("=", "=x"));
    const [original, reused, replaced] = service.verifyEmail.mock.calls.map(call => call[4]);
    expect(original.label).toBe("macOS · Chrome");
    expect(original.hashFor("u")).toBe(reused.hashFor("u"));
    expect(original.hashFor("u")).not.toBe(reused.hashFor("v"));
    expect(original.hashFor("u")).not.toBe(replaced.hashFor("u"));
    expect(JSON.stringify(await first.json())).not.toContain("device");
  });
  it("Google 补验沿用当前浏览器，不能用请求体指定浏览器或跳过验证", async () => {
    const { handle, request, browser, service } = fixture();
    service.verifyGoogle.mockRejectedValue(new AuthError("google-email-required"));
    const response = await handle(request({}, { credential: "token", challengeId: "id", code: "123456", browser: "forged" }), "google");
    expect(service.verifyGoogle).toHaveBeenCalledWith("token", expect.any(String), "test-ip", { id: "id", code: "123456", browser }, expect.objectContaining({ hashFor: expect.any(Function) }));
    expect((await response.json()).error).toBe("google-email-required");
    expect(response.headers.has("set-cookie")).toBe(false);
  });
  it.each(["password/register", "password/login", "password/verify-reset", "password/reset"])("已下线的接口 %s 返回 404 且不写 Cookie", async action => {
    const { handle, request } = fixture();
    const response = await handle(request(), action);
    expect(response.status).toBe(404);
    expect(response.headers.has("set-cookie")).toBe(false);
  });
  it.each(["register", "reset"])("拒绝旧发码用途 %s，不调用邮件服务", async purpose => {
    const { handle, request, service } = fixture();
    const response = await handle(request({}, { email: "test@example.com", purpose }), "email/code");
    expect(response.status).toBe(400);
    expect(service.sendEmail).not.toHaveBeenCalled();
  });
  it.each([undefined, "login"])("兼容新旧客户端的登录发码请求 %s", async purpose => {
    const { handle, request, service } = fixture();
    service.sendEmail.mockResolvedValue({ challengeId: "challenge" });
    const response = await handle(request({}, { email: "test@example.com", purpose }), "email/code");
    expect(response.status).toBe(200);
    expect(service.sendEmail).toHaveBeenCalledWith("test@example.com", expect.any(String), "test-ip");
  });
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

it("Google 脱敏邮箱仅随有效的原会话返回，切号、撤销、篡改或退出后不可复用", async () => {
  const f = fixture();
  const token = "g".repeat(43);
  const user = { id: "test", displayName: "旅行者" };
  const account = { ...user, maskedEmail: "te•••@example.com" };
  f.service.verifyGoogle.mockResolvedValue({ token, account, expiresAt: new Date(Date.now() + 300000) });
  const response = await f.handle(f.request(), "google");
  expect(await response.json()).toEqual({ account });
  const hint = response.headers.getSetCookie().find(cookie => cookie.startsWith("__Host-rb_google_hint="))!;
  expect(hint).toContain("HttpOnly; SameSite=Lax");
  expect(hint).toContain("Secure");
  const pair = hint.split(";")[0];
  const session = async (sessionToken: string, value = pair) => {
    const request = new Request("https://qqmap.app/api/auth/session", {
      headers: { cookie: `__Host-rb_session=${sessionToken}; ${value}` },
    });
    return (await f.handle(request, "session")).json();
  };
  f.service.getAccount.mockResolvedValue(user);
  expect(await session(token)).toEqual({ account });
  expect(await session("h".repeat(43))).toEqual({ account: user });
  expect(await session(token, pair.replace("=", "=x"))).toEqual({ account: user });
  expect(await session(token, "")).toEqual({ account: user });
  f.service.getAccount.mockResolvedValue(null);
  expect(await session(token)).toEqual({ account: null });
  for (const action of ["logout", "email/verify"]) {
    const result = await f.handle(f.request(), action);
    expect(result.headers.getSetCookie()).toContainEqual(expect.stringMatching(/^__Host-rb_google_hint=;.*Max-Age=0/));
  }
});
