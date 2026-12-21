import type { Account, LoginSession, EmailPurpose } from "./model";

export interface EmailChallenge {
  purpose?: EmailPurpose;
  id: string;
  emailHash: string;
  emailCiphertext: string;
  browserHash: string;
  codeDigest: string;
  expiresAt: Date;
}
export interface SessionProof {
  tokenHash: string;
  proofHash: string;
  expiresAt: Date;
}
export interface VerifiedGoogleEmail {
  lookup: string;
  ciphertext: string;
}
export interface IdentityRepository {
  reserveEmailChallenge(challenge: EmailChallenge, dailyLimit: number): Promise<void>;
  finishEmailDelivery(id: string, status: "sent" | "unknown" | "failed"): Promise<void>;
  consumeEmailChallenge(id: string, browserHash: string, codeDigest: string, proof: SessionProof, registrationHash?: string): Promise<Account>;
  findPasswordHash(emailHash: string): Promise<string | null>;
  loginPassword(emailHash: string, expectedHash: string, proof: SessionProof): Promise<Account>;
  authorizeReset(id: string, browserHash: string, codeDigest: string, ticketHash: string): Promise<void>;
  resetPassword(id: string, browserHash: string, ticketHash: string, passwordHash: string): Promise<void>;
  loginGoogle(subject: string, displayName: string, proof: SessionProof, email?: VerifiedGoogleEmail): Promise<Account>;
  findSession(tokenHash: string): Promise<Account | null>;
  revokeSession(tokenHash: string): Promise<void>;
}
export interface RateRule { key: string; limit: number; windowMs: number }
export interface LoginRateLimiter { consume(rules: RateRule[]): Promise<void> }
export interface EmailGateway { sendCode(email: string, code: string, purpose?: EmailPurpose): Promise<"sent" | "unknown" | "failed"> }
export interface GoogleIdentityVerifier { verify(credential: string, nonce: string): Promise<{ subject: string; displayName: string; verifiedEmail?: string }> }
export interface IdentityCryptography {
  hashPassword(password: string): Promise<string>;
  verifyPassword(password: string, hash: string | null): Promise<boolean>;
  randomToken(): string;
  randomCode(): string;
  randomId(): string;
  digest(purpose: string, value: string): string;
  encrypt(value: string): string;
}
export interface AuthenticationService {
  loginPassword(email: unknown, password: unknown, ip: string): Promise<LoginSession>;
  registerPassword(id: unknown, code: unknown, password: unknown, confirmation: unknown, browser: string, ip: string): Promise<LoginSession>;
  authorizeReset(id: unknown, code: unknown, browser: string, ip: string): Promise<{ ticket: string }>;
  resetPassword(id: unknown, ticket: unknown, password: unknown, confirmation: unknown, browser: string, ip: string): Promise<void>;
  sendEmail(email: unknown, browser: string, ip: string, purpose?: EmailPurpose): Promise<{ challengeId: string; expiresAt: number; resendAt: number; deliveryStatus: "sent" | "unknown" }>;
  verifyEmail(id: unknown, code: unknown, browser: string, ip: string): Promise<LoginSession>;
  verifyGoogle(credential: unknown, nonce: string, ip: string): Promise<LoginSession>;
  getAccount(token: string): Promise<Account | null>;
  logout(token: string): Promise<void>;
}
