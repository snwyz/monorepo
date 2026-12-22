import type { Account, LoginSession } from "./model";

export interface EmailChallenge {
  id: string;
  emailHash: string;
  emailCiphertext: string;
  browserHash: string;
  codeDigest: string;
  expiresAt: Date;
}
export interface LoginDevice {
  label: string;
  hashFor(userId: string): string;
}
export interface SessionProof {
  device?: LoginDevice;
  tokenHash: string;
  proofHash: string;
  expiresAt: Date;
}
export interface EmailChallengeProof {
  id: string;
  browserHash: string;
  digest: string;
}
export interface VerifiedGoogleEmail {
  credentialHash: string;
  gmail: boolean;
  lookup: string;
  ciphertext: string;
}
export interface IdentityRepository {
  reserveEmailChallenge(challenge: EmailChallenge, dailyLimit: number): Promise<void>;
  finishEmailDelivery(id: string, status: "sent" | "unknown" | "failed"): Promise<void>;
  consumeEmailChallenge(id: string, browserHash: string, codeDigest: string, proof: SessionProof): Promise<Account>;
  loginGoogle(subject: string, displayName: string, proof: SessionProof, email?: VerifiedGoogleEmail, challenge?: EmailChallengeProof): Promise<Account>;
  findSession(tokenHash: string): Promise<Account | null>;
  revokeSession(tokenHash: string): Promise<void>;
}
export interface RateRule { key: string; limit: number; windowMs: number }
export interface LoginRateLimiter { consume(rules: RateRule[]): Promise<void> }
export interface EmailGateway { sendCode(email: string, code: string): Promise<"sent" | "unknown" | "failed"> }
export interface GoogleIdentityVerifier { verify(credential: string, nonce: string): Promise<{ subject: string; displayName: string; verifiedEmail?: string }> }
export interface IdentityCryptography {
  randomToken(): string;
  randomCode(): string;
  randomId(): string;
  digest(purpose: string, value: string): string;
  encrypt(value: string): string;
}
export interface AuthenticationService {
  sendEmail(email: unknown, browser: string, ip: string): Promise<{ challengeId: string; expiresAt: number; resendAt: number; deliveryStatus: "sent" | "unknown" }>;
  verifyEmail(id: unknown, code: unknown, browser: string, ip: string, device?: LoginDevice): Promise<LoginSession>;
  verifyGoogle(credential: unknown, nonce: string, ip: string, verification?: { id: unknown; code: unknown; browser: string }, device?: LoginDevice): Promise<LoginSession>;
  getAccount(token: string): Promise<Account | null>;
  logout(token: string): Promise<void>;
}
