export type LoginMethod = "email" | "google";
export interface Account {
  id: string;
  displayName: string;
  maskedEmail?: string;
}
export interface LoginSession {
  account: Account;
  token: string;
  expiresAt: Date;
}
export type EmailPurpose = "login" | "register" | "reset";
export type AuthErrorCode = "password-required" | "invalid-password" | "password-mismatch" | "account-exists" | "no-account" | "invalid-email" | "invalid-code" | "expired" | "attempt-limit" | "rate-limited" | "unavailable" | "google-failed" | "forbidden" | "invalid-request";
export class AuthError extends Error {
  constructor(public readonly code: AuthErrorCode, public readonly retryAfter = 0) {
    super(code);
    this.name = "AuthError";
  }
}
export const CODE_TTL_MS = 5 * 60_000;
export const RESEND_MS = 60_000;
export const MAX_CODE_ATTEMPTS = 5;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;

// 不移除 + 标签或 Gmail 的点，避免将不同供应商地址错误合并。
export function normalizeEmail(value: unknown): string {
  if (typeof value !== "string") throw new AuthError("invalid-email");
  const email = value.trim().toLowerCase();
  const [local, domain, extra] = email.split("@");
  if (email.length > 254 || !local || local.length > 64 || !domain || extra !== undefined ||
      !/^[a-z0-9!#$%&'*+\-/=?^_`{|}~.]+$/.test(local) || local.startsWith(".") || local.endsWith(".") || local.includes("..") ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    throw new AuthError("invalid-email");
  }
  return email;
}

// 仅用于账号展示，前缀至少隐藏一位。输入已经过 normalizeEmail 校验。
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  return `${local.slice(0, Math.min(2, local.length - 1))}•••@${domain}`;
}

export function requireCode(value: unknown): string {
  if (typeof value !== "string" || !/^\d{6}$/.test(value)) throw new AuthError("invalid-code");
  return value;
}
export function requireChallengeId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)) throw new AuthError("invalid-request");
  return value;
}

export function requirePassword(value: unknown, confirmation: unknown): string {
  if (typeof value !== "string" || value.length > 128 || Array.from(value).length < 12 || !value.trim()) {
    throw new AuthError("invalid-password");
  }
  if (confirmation !== value) throw new AuthError("password-mismatch");
  return value;
}
