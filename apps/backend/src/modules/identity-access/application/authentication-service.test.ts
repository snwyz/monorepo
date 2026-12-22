import { describe, expect, it, vi } from "vitest";
import { createAuthenticationService } from "./authentication-service";
import { createIdentityCryptography } from "../infrastructure/cryptography";
import { AuthError, normalizeEmail } from "../domain/model";
import type { IdentityRepository } from "../domain/ports";

function fixture() {
  const repository: IdentityRepository = { reserveEmailChallenge: vi.fn(), finishEmailDelivery: vi.fn(), consumeEmailChallenge: vi.fn().mockResolvedValue({ id: "user", displayName: "旅行者" }), loginGoogle: vi.fn().mockResolvedValue({ id: "google-user", displayName: "Google 用户" }), findSession: vi.fn(), revokeSession: vi.fn() };
  const crypto = createIdentityCryptography("1".repeat(64), "2".repeat(64));
  const limiter = { consume: vi.fn().mockResolvedValue(undefined) };
  const mail = { sendCode: vi.fn().mockResolvedValue("sent") };
  const google = { verify: vi.fn().mockResolvedValue({ subject: "subject", displayName: "Google 用户" }) };
  const service = createAuthenticationService({ repository, limiter, mail, google, crypto, dailyEmailLimit: 200, now: () => 1_800_000_000_000 });
  return { service, repository, limiter, mail, google, crypto };
}
describe("身份登录用例", () => {
  it("规范化邮箱但不擅自合并点和加号，拒绝多收件人/头注入", () => {
    expect(normalizeEmail(" Alice+trip@Example.COM ")).toBe("alice+trip@example.com");
    for (const value of ["a@b.com,c@d.com", "a@b.com\r\nBcc:c@d.com", ".a@b.com", "a..b@c.com", "a@-x.com"]) expect(() => normalizeEmail(value)).toThrow();
  });
  it("生成随机六位码，只把加密邮箱和挑战绑定摘要交给持久层", async () => {
    const f = fixture();
    const response = await f.service.sendEmail("Alice@example.com", "browser", "127.0.0.1");
    const [email, code] = f.mail.sendCode.mock.calls[0];
    const challenge = vi.mocked(f.repository.reserveEmailChallenge).mock.calls[0][0];
    expect(email).toBe("alice@example.com"); expect(code).toMatch(/^\d{6}$/);
    expect(challenge.codeDigest).toBe(f.crypto.digest("email-code", `${response.challengeId}:${code}`));
    expect(challenge.emailCiphertext).not.toContain(email);
    expect(JSON.stringify(response)).not.toContain(code);
    expect(response.expiresAt - 1_800_000_000_000).toBe(300000);
    expect(f.limiter.consume.mock.calls[0][0]).toHaveLength(7);
    expect(f.repository.reserveEmailChallenge).toHaveBeenCalledBefore(f.mail.sendCode);
  });
  it("限流/Redis 故障后不发邮件、不创建挑战", async () => {
    const f = fixture(); f.limiter.consume.mockRejectedValue(new AuthError("unavailable"));
    await expect(f.service.sendEmail("a@b.com", "browser", "ip")).rejects.toMatchObject({ code: "unavailable" });
    expect(f.mail.sendCode).not.toHaveBeenCalled(); expect(f.repository.reserveEmailChallenge).not.toHaveBeenCalled();
  });
  it("数据库预算拒绝后不发邮件", async () => {
    const f = fixture(); vi.mocked(f.repository.reserveEmailChallenge).mockRejectedValue(new AuthError("rate-limited"));
    await expect(f.service.sendEmail("a@b.com", "browser", "ip")).rejects.toMatchObject({ code: "rate-limited" });
    expect(f.mail.sendCode).not.toHaveBeenCalled();
  });
  it("供应商超时保留未知挑战而不自动重发", async () => {
    const f = fixture(); f.mail.sendCode.mockRejectedValue(new Error("timeout"));
    const result = await f.service.sendEmail("a@b.com", "browser", "ip");
    expect(f.mail.sendCode).toHaveBeenCalledTimes(1);
    expect(f.repository.finishEmailDelivery).toHaveBeenCalledWith(result.challengeId, "unknown");
  });
  it("错误验证码不签发会话，成功后的 token 不以明文传给仓储", async () => {
    const f = fixture();
    const id = "00000000-0000-4000-8000-000000000000";
    vi.mocked(f.repository.consumeEmailChallenge).mockRejectedValueOnce(new AuthError("invalid-code"));
    await expect(f.service.verifyEmail(id, "123456", "browser", "ip")).rejects.toMatchObject({ code: "invalid-code" });
    const result = await f.service.verifyEmail(id, "123456", "browser", "ip");
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const call = vi.mocked(f.repository.consumeEmailChallenge).mock.calls[1];
    expect(call[3].tokenHash).toBe(f.crypto.digest("session", result.token));
    expect(JSON.stringify(call)).not.toContain(result.token);
  });
  it("仅已验证的 Gmail 使用直接关联，其他域名即使包含 gmail.com 也必须补验", async () => {
    const f = fixture();
    const id = f.crypto.randomId();
    f.google.verify.mockResolvedValueOnce({ subject: "google", displayName: "用户", verifiedEmail: "qa@gmail.com" })
      .mockResolvedValueOnce({ subject: "other", displayName: "用户", verifiedEmail: "qa@gmail.com.test" });
    await f.service.verifyGoogle("header.payload.signature", "nonce", "ip");
    await f.service.verifyGoogle("header.payload.signature", "nonce2", "ip", { id, browser: "browser", code: "123456" });
    const calls = vi.mocked(f.repository.loginGoogle).mock.calls;
    expect(calls[0][3]?.gmail).toBe(true);
    expect(calls[1][3]?.gmail).toBe(false);
    expect(calls[1][4]).toEqual({ id, browserHash: f.crypto.digest("browser", "browser"),
      digest: f.crypto.digest("email-code", id + ":123456") });
  });
  it("Google 传递已验证 subject 及两种独立用途的邮箱摘要，第三方邮箱需补验", async () => {
    const f = fixture();
    f.google.verify.mockResolvedValue({ subject: "subject", displayName: "Google 用户", verifiedEmail: "qauser@example.com" });
    const session = await f.service.verifyGoogle("header.payload.signature", "nonce", "ip");
    expect(session.account.maskedEmail).toBe("qa•••@example.com");
    expect(f.google.verify).toHaveBeenCalledWith("header.payload.signature", "nonce");
    const call = vi.mocked(f.repository.loginGoogle).mock.calls[0];
    expect(call[0]).toBe("subject");
    expect(call[3]?.gmail).toBe(false);
    expect(call[3]?.credentialHash).toBe(f.crypto.digest("email", "qauser@example.com"));
    expect(call[3]?.lookup).toBe(f.crypto.digest("google-email", "qauser@example.com"));
    expect(call[3]?.ciphertext).toMatch(/^v1\./);
    expect(JSON.stringify([call, session])).not.toContain("qauser@example.com");
  });
});
