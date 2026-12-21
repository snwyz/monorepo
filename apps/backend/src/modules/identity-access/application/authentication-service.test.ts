import { describe, expect, it, vi } from "vitest";
import { createAuthenticationService } from "./authentication-service";
import { createIdentityCryptography } from "../infrastructure/cryptography";
import { AuthError, normalizeEmail } from "../domain/model";
import type { IdentityRepository } from "../domain/ports";

function fixture() {
  const repository: IdentityRepository = { findPasswordHash: vi.fn(), loginPassword: vi.fn(), authorizeReset: vi.fn(), resetPassword: vi.fn(), reserveEmailChallenge: vi.fn(), finishEmailDelivery: vi.fn(), consumeEmailChallenge: vi.fn().mockResolvedValue({ id: "user", displayName: "旅行者" }), loginGoogle: vi.fn().mockResolvedValue({ id: "google-user", displayName: "Google 用户" }), findSession: vi.fn(), revokeSession: vi.fn() };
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
  it("Google 仅使用已验证的 subject，不按邮箱合并账号", async () => {
    const f = fixture();
    f.google.verify.mockResolvedValue({ subject: "subject", displayName: "Google 用户", verifiedEmail: "qauser@example.com" });
    const session = await f.service.verifyGoogle("header.payload.signature", "nonce", "ip");
    expect(session.account.maskedEmail).toBe("qa•••@example.com");
    expect(f.google.verify).toHaveBeenCalledWith("header.payload.signature", "nonce");
    const call = vi.mocked(f.repository.loginGoogle).mock.calls[0];
    expect(call[0]).toBe("subject");
    expect(call[3]?.lookup).toBe(f.crypto.digest("google-email", "qauser@example.com"));
    expect(call[3]?.ciphertext).toMatch(/^v1\./);
    expect(JSON.stringify([call, session])).not.toContain("qauser@example.com");
  });
});

describe("密码登录约束", () => {
  it("新用户和错误密码对外提示一致，不签发会话", async () => {
    const { service, repository, crypto } = fixture();
    const password = "synthetic-passphrase";
    const digest = await crypto.hashPassword(password);
    expect(digest).not.toContain(password);
    expect(await crypto.hashPassword(password)).not.toBe(digest);
    vi.mocked(repository.findPasswordHash).mockResolvedValueOnce(null).mockResolvedValueOnce(digest);
    for (const input of [password, "invalid-password"]) {
      await expect(service.loginPassword("test@example.com", input, "ip")).rejects.toMatchObject({ code: "password-required" });
    }
    expect(repository.loginPassword).not.toHaveBeenCalled();
  });
  it("重置和注册校验密码，拒绝空白、过短、超长与不一致输入", async () => {
    const { service, repository } = fixture();
    const id = "00000000-0000-4000-8000-000000000000";
    for (const input of [" ".repeat(12), "12345678901", "a".repeat(129)]) {
      await expect(service.registerPassword(id, "123456", input, input, "browser", "ip")).rejects.toMatchObject({ code: "invalid-password" });
    }
    await expect(service.resetPassword(id, "x".repeat(43), "synthetic-password", "another", "browser", "ip")).rejects.toMatchObject({ code: "password-mismatch" });
    expect(repository.consumeEmailChallenge).not.toHaveBeenCalled();
    expect(repository.resetPassword).not.toHaveBeenCalled();
  });
});
