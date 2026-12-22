import type { EmailChallenge } from "@/domain/identity-access/login-panel-state";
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
  send: (email: string, csrf: string, signal: AbortSignal) =>
    request<EmailChallenge>("email/code", { email }, csrf, signal),
  verify: (challengeId: string, code: string, csrf: string, signal?: AbortSignal) => request<{ account: Account }>("email/verify", { challengeId, code }, csrf, signal),
  google: (credential: string, csrf: string, signal?: AbortSignal, verification?: { challengeId: string; code: string }) =>
    request<{ account: Account }>("google", { credential, ...verification }, csrf, signal),
  logout: (csrf: string, signal?: AbortSignal) => request<{ account: null }>("logout", {}, csrf, signal),
};
