import { AuthError, CODE_TTL_MS, RESEND_MS, SESSION_TTL_MS, maskEmail, normalizeEmail, requireChallengeId, requireCode } from "../domain/model";
import type { AuthenticationService, EmailGateway, GoogleIdentityVerifier, IdentityCryptography, IdentityRepository, LoginDevice, LoginRateLimiter, RateRule } from "../domain/ports";

interface Dependencies {
  repository: IdentityRepository;
  limiter: LoginRateLimiter;
  mail: EmailGateway;
  google: GoogleIdentityVerifier;
  crypto: IdentityCryptography;
  dailyEmailLimit: number;
  now?: () => number;
}
export function createAuthenticationService({ repository, limiter, mail, google, crypto, dailyEmailLimit, now = Date.now }: Dependencies): AuthenticationService {
  const rule = (key: string, limit: number, windowMs: number): RateRule => ({ key, limit, windowMs });
  const ipKey = (ip: string) => crypto.digest("rate-ip", ip);
  const session = (source: string, device?: LoginDevice) => {
    const token = crypto.randomToken();
    return { token, proof: { device, tokenHash: crypto.digest("session", token), proofHash: crypto.digest("login-proof", source), expiresAt: new Date(now() + SESSION_TTL_MS) } };
  };
  const digestCode = (id: string, code: string) => crypto.digest("email-code", `${id}:${code}`);
  async function challenge(value: unknown, input: unknown, ip: string) {
    const id = requireChallengeId(value);
    const code = requireCode(input);
    await limiter.consume([rule(`verify:ip:${ipKey(ip)}`, 30, 600_000), rule(`verify:challenge:${id}`, 10, 600_000), rule("verify:global", 300, 60_000)]);
    return { id, digest: digestCode(id, code) };
  }
  return {
    async sendEmail(value, browser, ip) {
      const email = normalizeEmail(value);
      const emailHash = crypto.digest("email", email);
      await limiter.consume([
        rule(`send:cooldown:${emailHash}`, 1, RESEND_MS),
        rule(`send:email-hour:${emailHash}`, 5, 3_600_000),
        rule(`send:email-day:${emailHash}`, 10, 86_400_000),
        rule(`send:ip-ten-min:${ipKey(ip)}`, 10, 600_000),
        rule(`send:ip-day:${ipKey(ip)}`, 30, 86_400_000),
        rule("send:global-minute", 10, 60_000),
        rule("send:global-day", dailyEmailLimit, 86_400_000),
      ]);
      const id = crypto.randomId();
      const code = crypto.randomCode();
      const requestedAt = now();
      const expiresAt = requestedAt + CODE_TTL_MS;
      await repository.reserveEmailChallenge({ id, emailHash, emailCiphertext: crypto.encrypt(email), browserHash: crypto.digest("browser", browser), codeDigest: digestCode(id, code), expiresAt: new Date(expiresAt) }, dailyEmailLimit);
      // 超时可能已经发送：不自动重试、不返还额度，已预留的挑战可以接收迟到邮件。
      let status: "sent" | "unknown" | "failed" = "unknown";
      try { status = await mail.sendCode(email, code); } catch { /* 保留未知结果 */ }
      await repository.finishEmailDelivery(id, status);
      if (status === "failed") throw new AuthError("unavailable", 60);
      return { challengeId: id, expiresAt, resendAt: requestedAt + RESEND_MS, deliveryStatus: status };
    },
    async verifyEmail(value, inputCode, browser, ip, device) {
      const { id, digest } = await challenge(value, inputCode, ip);
      const { token, proof } = session(`email:${id}`, device);
      const account = await repository.consumeEmailChallenge(id, crypto.digest("browser", browser), digest, proof);
      return { token, account, expiresAt: proof.expiresAt };
    },
    async verifyGoogle(credential, nonce, ip, verification, device) {
      if (typeof credential !== "string" || credential.length > 8192 || credential.split(".").length !== 3) throw new AuthError("google-failed");
      await limiter.consume([rule(`google:ip:${ipKey(ip)}`, 20, 600_000), rule("google:global", 100, 60_000)]);
      const identity = await google.verify(credential, nonce);
      const { token, proof } = session(`google:${nonce}`, device);
      const email = identity.verifiedEmail;
      // 第三方邮箱即使曾由 Google 验证，也需要一次当前邮箱持有证明。
      const contact = email ? {
        credentialHash: crypto.digest("email", email),
        gmail: email.endsWith("@gmail.com"),
        lookup: crypto.digest("google-email", email),
        ciphertext: crypto.encrypt(email),
      } : undefined;
      const mailbox = verification ? {
        ...await challenge(verification.id, verification.code, ip),
        browserHash: crypto.digest("browser", verification.browser),
      } : undefined;
      const user = await repository.loginGoogle(identity.subject, identity.displayName, proof, contact, mailbox);
      const account = email && !user.maskedEmail ? { ...user, maskedEmail: maskEmail(email) } : user;
      return { token, account, expiresAt: proof.expiresAt };
    },
    getAccount: token => repository.findSession(crypto.digest("session", token)),
    logout: token => repository.revokeSession(crypto.digest("session", token)),
  };
}
