import type { EmailChallenge, EmailPurpose } from "@/domain/identity-access/login-panel-state";
import type { Account } from "@/domain/identity-access/model";

export interface BrowserLoginContext { csrf: string; nonce: string; googleClientId: string | null; emailEnabled: boolean }
export class LoginRequestError extends Error {
  constructor(public readonly code: string, message: string, public readonly retryAfter = 0) { super(message); }
}
async function request<T>(path: string, body?: unknown, csrf?: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/auth/${path}`, {
    method: body === undefined ? "GET" : "POST", credentials: "same-origin", cache: "no-store",
    headers: body === undefined ? undefined : { "Content-Type": "application/json", "X-Auth-CSRF": csrf ?? "" },
    body: body === undefined ? undefined : JSON.stringify(body), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
  });
  const data = await response.json();
  if (!response.ok) throw new LoginRequestError(typeof data.error === "string" ? data.error : "unavailable", typeof data.message === "string" ? data.message : "登录服务暂时不可用。", Number(data.retryAfter) || 0);
  return data as T;
}
export const authBrowserClient = {
  context: (signal?: AbortSignal) => request<BrowserLoginContext>("context", undefined, undefined, signal),
  session: (signal?: AbortSignal) => request<{ account: Account | null }>("session", undefined, undefined, signal),
  send: (email: string, purpose: EmailPurpose, csrf: string, signal: AbortSignal) =>
    request<EmailChallenge>("email/code", { email, purpose }, csrf, signal),
  loginPassword: (email: string, password: string, csrf: string, signal: AbortSignal) =>
    request<{ account: Account }>("password/login", { email, password }, csrf, signal),
  register: (data: { challengeId: string; code: string; password: string; confirmation: string }, csrf: string, signal: AbortSignal) =>
    request<{ account: Account }>("password/register", data, csrf, signal),
  verifyReset: (challengeId: string, code: string, csrf: string, signal: AbortSignal) =>
    request<{ ticket: string }>("password/verify-reset", { challengeId, code }, csrf, signal),
  reset: (data: { challengeId: string; ticket: string; password: string; confirmation: string }, csrf: string, signal: AbortSignal) =>
    request<{ reset: true }>("password/reset", data, csrf, signal),
  verify: (challengeId: string, code: string, csrf: string, signal?: AbortSignal) => request<{ account: Account }>("email/verify", { challengeId, code }, csrf, signal),
  google: (credential: string, csrf: string, signal?: AbortSignal) => request<{ account: Account }>("google", { credential }, csrf, signal),
  logout: (csrf: string, signal?: AbortSignal) => request<{ account: null }>("logout", {}, csrf, signal),
};
