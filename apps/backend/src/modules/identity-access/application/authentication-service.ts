import { AuthError, CODE_TTL_MS, RESEND_MS, SESSION_TTL_MS, maskEmail, normalizeEmail, requireChallengeId, requireCode, requirePassword, type EmailPurpose } from "../domain/model";
import type { AuthenticationService, EmailGateway, GoogleIdentityVerifier, IdentityCryptography, IdentityRepository, LoginRateLimiter, RateRule } from "../domain/ports";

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
  const session = (source: string) => {
    const token = crypto.randomToken();
    return { token, proof: { tokenHash: crypto.digest("session", token), proofHash: crypto.digest("login-proof", source), expiresAt: new Date(now() + SESSION_TTL_MS) } };
  };
  const digestCode = (purpose: EmailPurpose, id: string, code: string) =>
    crypto.digest(purpose === "login" ? "email-code" : `email-code:${purpose}`, `${id}:${code}`);
  async function challenge(value: unknown, input: unknown, ip: string, purpose: EmailPurpose) {
    const id = requireChallengeId(value);
    const code = requireCode(input);
    await limiter.consume([rule(`verify:ip:${ipKey(ip)}`, 30, 600_000), rule(`verify:challenge:${id}`, 10, 600_000), rule("verify:global", 300, 60_000)]);
    return { id, digest: digestCode(purpose, id, code) };
  }
  const passwordLimit = (ip: string, subject: string) => limiter.consume([
    rule(`password:ip:${ipKey(ip)}`, 20, 600_000),
    rule(`password:subject:${subject}`, 8, 600_000),
    rule("password:global", 100, 60_000),
  ]);
  const ticketHash = (id: string, ticket: string) => crypto.digest("password-reset", `${id}:${ticket}`);
  return {
    async sendEmail(value, browser, ip, purpose = "login") {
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
      await repository.reserveEmailChallenge({ id, purpose, emailHash, emailCiphertext: crypto.encrypt(email), browserHash: crypto.digest("browser", browser), codeDigest: digestCode(purpose, id, code), expiresAt: new Date(expiresAt) }, dailyEmailLimit);
      // 超时可能已经发送：不自动重试、不返还额度，已预留的挑战可以接收迟到邮件。
      let status: "sent" | "unknown" | "failed" = "unknown";
      try { status = await mail.sendCode(email, code, purpose); } catch { /* 保留未知结果 */ }
      await repository.finishEmailDelivery(id, status);
      if (status === "failed") throw new AuthError("unavailable", 60);
      return { challengeId: id, expiresAt, resendAt: requestedAt + RESEND_MS, deliveryStatus: status };
    },
    async verifyEmail(value, inputCode, browser, ip) {
      const { id, digest } = await challenge(value, inputCode, ip, "login");
      const { token, proof } = session(`email:${id}`);
      const account = await repository.consumeEmailChallenge(id, crypto.digest("browser", browser), digest, proof);
      return { token, account, expiresAt: proof.expiresAt };
    },
    async loginPassword(value, password, ip) {
      const emailHash = crypto.digest("email", normalizeEmail(value));
      if (typeof password !== "string" || !password || password.length > 128) throw new AuthError("invalid-password");
      await passwordLimit(ip, emailHash);
      const hash = await repository.findPasswordHash(emailHash);
      if (!await crypto.verifyPassword(password, hash) || !hash) throw new AuthError("password-required");
      const { token, proof } = session(`password:${crypto.randomId()}`);
      const account = await repository.loginPassword(emailHash, hash, proof);
      return { token, account, expiresAt: proof.expiresAt };
    },
    async registerPassword(value, code, password, confirmation, browser, ip) {
      const secret = requirePassword(password, confirmation);
      const { id, digest } = await challenge(value, code, ip, "register");
      await passwordLimit(ip, id);
      const hash = await crypto.hashPassword(secret);
      const { token, proof } = session(`register:${id}`);
      const account = await repository.consumeEmailChallenge(id, crypto.digest("browser", browser), digest, proof, hash);
      return { token, account, expiresAt: proof.expiresAt };
    },
    async authorizeReset(value, code, browser, ip) {
      const { id, digest } = await challenge(value, code, ip, "reset");
      const ticket = crypto.randomToken();
      await repository.authorizeReset(id, crypto.digest("browser", browser), digest, ticketHash(id, ticket));
      return { ticket };
    },
    async resetPassword(value, ticket, password, confirmation, browser, ip) {
      const id = requireChallengeId(value);
      if (typeof ticket !== "string" || !/^[a-zA-Z0-9_-]{43}$/.test(ticket)) throw new AuthError("expired");
      const secret = requirePassword(password, confirmation);
      await passwordLimit(ip, id);
      const hash = await crypto.hashPassword(secret);
      await repository.resetPassword(id, crypto.digest("browser", browser), ticketHash(id, ticket), hash);
    },
    async verifyGoogle(credential, nonce, ip) {
      if (typeof credential !== "string" || credential.length > 8192 || credential.split(".").length !== 3) throw new AuthError("google-failed");
      await limiter.consume([rule(`google:ip:${ipKey(ip)}`, 20, 600_000), rule("google:global", 100, 60_000)]);
      const identity = await google.verify(credential, nonce);
      const { token, proof } = session(`google:${nonce}`);
      const email = identity.verifiedEmail;
      const contact = email ? { lookup: crypto.digest("google-email", email), ciphertext: crypto.encrypt(email) } : undefined;
      const user = await repository.loginGoogle(identity.subject, identity.displayName, proof, contact);
      const account = email ? { ...user, maskedEmail: maskEmail(email) } : user;
      return { token, account, expiresAt: proof.expiresAt };
    },
    getAccount: token => repository.findSession(crypto.digest("session", token)),
    logout: token => repository.revokeSession(crypto.digest("session", token)),
  };
}
