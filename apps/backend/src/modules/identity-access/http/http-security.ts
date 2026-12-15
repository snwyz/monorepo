import { AuthError } from "../domain/model";
import type { IdentityCryptography } from "../domain/ports";
import { constantTimeEqual } from "../infrastructure/cryptography";

const CONTEXT_TTL = 10 * 60_000;
export function readCookie(request: Request, name: string): string {
  const cookie = request.headers.get("cookie") ?? "";
  const values = cookie.split(";").map(part => part.trim()).filter(part => part.startsWith(`${name}=`));
  if (values.length !== 1) return "";
  return values[0].slice(name.length + 1);
}
export function issueBrowserContext(crypto: IdentityCryptography, now = Date.now()): string {
  const value = `${crypto.randomToken()}.${now + CONTEXT_TTL}`;
  return `${value}.${crypto.digest("context", value)}`;
}
export function validBrowserContext(value: string, crypto: IdentityCryptography, now = Date.now()): boolean {
  const parts = value.split(".");
  if (parts.length !== 3 || !/^[a-zA-Z0-9_-]{43}$/.test(parts[0]) || !/^\d{13}$/.test(parts[1]) || !/^[a-f0-9]{64}$/.test(parts[2])) return false;
  const expires = Number(parts[1]);
  return expires > now && expires <= now + CONTEXT_TTL && constantTimeEqual(parts[2], crypto.digest("context", `${parts[0]}.${parts[1]}`));
}
export function requireSameOrigin(request: Request, origin: string): void {
  if (request.headers.get("origin") !== origin || request.headers.get("sec-fetch-site") === "cross-site") throw new AuthError("forbidden");
}
export function requireCsrf(request: Request, browser: string, crypto: IdentityCryptography): void {
  if (!validBrowserContext(browser, crypto) || !constantTimeEqual(request.headers.get("x-auth-csrf") ?? "", crypto.digest("csrf", browser))) throw new AuthError("expired");
}
export async function readAuthBody(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new AuthError("invalid-request");
  if (Number(request.headers.get("content-length")) > 12_288) throw new AuthError("invalid-request");
  const reader = request.body?.getReader();
  if (!reader) throw new AuthError("invalid-request");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 12_288) { await reader.cancel(); throw new AuthError("invalid-request"); }
      chunks.push(value);
    }
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch { throw new AuthError("invalid-request"); }
  finally { reader.releaseLock(); }
}
export function cookieHeader(name: string, value: string, maxAge: number, secure: boolean): string {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

// Cookie 只承载本次 Google 登录的脱敏展示信息，不能单独建立或延长会话。
export function issueGoogleEmailHint(maskedEmail: string, token: string, crypto: IdentityCryptography): string {
  const text = Buffer.from(maskedEmail).toString("base64url");
  return `${text}.${crypto.digest("google-email-hint", `${token}\0${text}`)}`;
}

export function readGoogleEmailHint(value: string, token: string, crypto: IdentityCryptography): string | undefined {
  const match = /^([A-Za-z0-9_-]{1,360})\.([a-f0-9]{64})$/.exec(value);
  if (!match) return;
  const [, text, tag] = match;
  if (!constantTimeEqual(crypto.digest("google-email-hint", `${token}\0${text}`), tag)) return;
  return Buffer.from(text, "base64url").toString("utf8");
}
