import { requireAuthGateway } from "./gateway-security";
import { AuthError } from "../domain/model";
import type { AuthenticationRuntime } from "../infrastructure/create-authentication-runtime";
import { cookieHeader, issueBrowserContext, issueGoogleEmailHint, readGoogleEmailHint, readAuthBody, readCookie, requireCsrf, requireSameOrigin, validBrowserContext } from "./http-security";

const errorMessages = {
  "password-required": "邮箱或密码不匹配。新用户请验证邮箱并确认密码，已有账户可返回重试或找回密码。",
  "invalid-password": "请使用 12 至 128 个字符的密码。", "password-mismatch": "两次输入的密码不一致。",
  "account-exists": "此邮箱已有账户，请使用验证码登录或找回密码。", "no-account": "此邮箱尚未注册，请返回登录页注册。",
  "invalid-email": "请输入有效的邮箱地址。", "invalid-code": "验证码不正确，请检查后再试。", expired: "验证已过期，请重新登录。",
  "attempt-limit": "尝试次数过多，请重新获取验证码。", "rate-limited": "操作太频繁，请稍后再试。", unavailable: "登录服务暂时不可用，请稍后重试。",
  "google-failed": "Google 登录未完成，你也可以使用邮箱登录。", forbidden: "无法完成此操作，请重新打开登录窗口。", "invalid-request": "请求无效，请重新尝试。",
};
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers });
export function createAuthHttpHandler(getRuntime: () => Promise<AuthenticationRuntime>, getIp = requireAuthGateway) {
  return async (request: Request, action: string): Promise<Response> => {
    if (!((request.method === "GET" && ["context", "session"].includes(action)) || (request.method === "POST" && ["email/code", "email/verify", "password/login", "password/register", "password/verify-reset", "password/reset", "google", "logout"].includes(action)))) return json({ error: "not-found" }, 404);
    try {
      const ip = getIp(request);
      const { config, crypto, limiter, service } = await getRuntime();
      if (request.method === "POST") requireSameOrigin(request, config.origin);
      await limiter.consume([{ key: `request:ip:${crypto.digest("rate-ip", ip)}`, limit: 120, windowMs: 60_000 }, { key: "request:global", limit: 3000, windowMs: 60_000 }]);
      const contextName = config.secureCookies ? "__Host-rb_login" : "rb_login";
      const sessionName = config.secureCookies ? "__Host-rb_session" : "rb_session";
      const hintName = config.secureCookies ? "__Host-rb_google_hint" : "rb_google_hint";
      const browser = readCookie(request, contextName);
      const token = readCookie(request, sessionName);
      if (action === "context") {
        const value = validBrowserContext(browser, crypto) ? browser : issueBrowserContext(crypto);
        const response = json({ csrf: crypto.digest("csrf", value), nonce: crypto.digest("google-nonce", value), googleClientId: config.googleClientId || null, emailEnabled: config.mail.enabled });
        response.headers.append("Set-Cookie", cookieHeader(contextName, value, 600, config.secureCookies));
        return response;
      }
      if (action === "session") {
        const account = /^[a-zA-Z0-9_-]{43}$/.test(token) ? await service.getAccount(token) : null;
        if (!account || account.maskedEmail) return json({ account });
        const maskedEmail = readGoogleEmailHint(readCookie(request, hintName), token, crypto);
        return json({ account: maskedEmail ? { ...account, maskedEmail } : account });
      }
      requireCsrf(request, browser, crypto);
      const body = await readAuthBody(request);
      if (action === "logout") {
        if (/^[a-zA-Z0-9_-]{43}$/.test(token)) await service.logout(token);
        const response = json({ account: null });
        response.headers.append("Set-Cookie", cookieHeader(sessionName, "", 0, config.secureCookies));
        response.headers.append("Set-Cookie", cookieHeader(hintName, "", 0, config.secureCookies));
        response.headers.append("Set-Cookie", cookieHeader(contextName, "", 0, config.secureCookies));
        return response;
      }
      if (action === "email/code") {
        if (!config.mail.enabled) throw new AuthError("unavailable");
        const purpose = body.purpose;
        if (purpose !== undefined && purpose !== "login" && purpose !== "register" && purpose !== "reset") throw new AuthError("invalid-request");
        return json(await service.sendEmail(body.email, browser, ip, purpose));
      }
      if (action === "password/verify-reset") {
        return json(await service.authorizeReset(body.challengeId, body.code, browser, ip));
      }
      if (action === "password/reset") {
        await service.resetPassword(body.challengeId, body.ticket, body.password, body.confirmation, browser, ip);
        return json({ reset: true });
      }
      const authenticate = () => {
        switch (action) {
          case "email/verify": return service.verifyEmail(body.challengeId, body.code, browser, ip);
          case "password/register": return service.registerPassword(body.challengeId, body.code, body.password, body.confirmation, browser, ip);
          case "password/login": return service.loginPassword(body.email, body.password, ip);
          case "google": return service.verifyGoogle(body.credential, crypto.digest("google-nonce", browser), ip);
          default: throw new AuthError("invalid-request");
        }
      };
      const session = await authenticate();
      const response = json({ account: session.account });
      const maxAge = Math.max(0, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000));
      const hint = action === "google" && session.account.maskedEmail
        ? issueGoogleEmailHint(session.account.maskedEmail, session.token, crypto)
        : "";
      response.headers.append("Set-Cookie", cookieHeader(sessionName, session.token, maxAge, config.secureCookies));
      response.headers.append("Set-Cookie", cookieHeader(hintName, hint, hint ? maxAge : 0, config.secureCookies));
      response.headers.append("Set-Cookie", cookieHeader(contextName, "", 0, config.secureCookies));
      return response;
    } catch (error) {
      const failure = error instanceof AuthError ? error : new AuthError("unavailable");
      const status = failure.code === "rate-limited" ? 429 : failure.code === "unavailable" ? 503 : failure.code === "forbidden" ? 403 : 400;
      const response = json({ error: failure.code, message: errorMessages[failure.code], retryAfter: failure.retryAfter }, status);
      if (failure.retryAfter) response.headers.set("Retry-After", String(failure.retryAfter));
      return response;
    }
  };
}
