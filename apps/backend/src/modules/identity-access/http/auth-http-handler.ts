import { loginDevice } from "./login-device";
import { requireAuthGateway } from "./gateway-security";
import { AuthError } from "../domain/model";
import type { AuthenticationRuntime } from "../infrastructure/create-authentication-runtime";
import { cookieHeader, issueBrowserContext, issueGoogleEmailHint, readGoogleEmailHint, readAuthBody, readCookie, requireCsrf, requireSameOrigin, validBrowserContext } from "./http-security";

const errorMessages = {
  "invalid-email": "请输入有效的邮箱地址。", "invalid-code": "验证码不正确，请检查后再试。", expired: "验证已过期，请重新登录。",
  "attempt-limit": "尝试次数过多，请重新获取验证码。", "rate-limited": "操作太频繁，请稍后再试。", unavailable: "登录服务暂时不可用，请稍后重试。",
  "google-email-required": "首次关联 Google，请使用该 Google 账号的邮箱完成验证码验证。",
  "identity-conflict": "登录身份已关联其他账号，无法自动合并。请使用原登录方式。",
  "google-failed": "Google 登录未完成，你也可以使用邮箱登录。", forbidden: "无法完成此操作，请重新打开登录窗口。", "invalid-request": "请求无效，请重新尝试。",
};
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers });
export function createAuthHttpHandler(getRuntime: () => Promise<AuthenticationRuntime>, getIp = requireAuthGateway) {
  return async (request: Request, action: string): Promise<Response> => {
    if (!((request.method === "GET" && ["context", "session"].includes(action)) || (request.method === "POST" && ["email/code", "email/verify", "google", "logout"].includes(action)))) return json({ error: "not-found" }, 404);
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
        if (body.purpose !== undefined && body.purpose !== "login") throw new AuthError("invalid-request");
        return json(await service.sendEmail(body.email, browser, ip));
      }
      const login = loginDevice(request, crypto, config.secureCookies);
      const authenticate = () => {
        switch (action) {
          case "email/verify": return service.verifyEmail(body.challengeId, body.code, browser, ip, login.device);
          case "google": {
            const verification = body.challengeId !== undefined || body.code !== undefined
              ? { id: body.challengeId, code: body.code, browser } : undefined;
            return service.verifyGoogle(body.credential, crypto.digest("google-nonce", browser), ip, verification, login.device);
          }
          default: throw new AuthError("invalid-request");
        }
      };
      const session = await authenticate();
      const response = json({ account: session.account });
      const maxAge = Math.max(0, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000));
      const hint = action === "google" && session.account.maskedEmail
        ? issueGoogleEmailHint(session.account.maskedEmail, session.token, crypto)
        : "";
      response.headers.append("Set-Cookie", login.cookie);
      response.headers.append("Set-Cookie", cookieHeader(sessionName, session.token, maxAge, config.secureCookies));
      response.headers.append("Set-Cookie", cookieHeader(hintName, hint, hint ? maxAge : 0, config.secureCookies));
      response.headers.append("Set-Cookie", cookieHeader(contextName, "", 0, config.secureCookies));
      return response;
    } catch (error) {
      const failure = error instanceof AuthError ? error : new AuthError("unavailable");
      const status = failure.code === "rate-limited" ? 429 : failure.code === "unavailable" ? 503 : failure.code === "forbidden" ? 403 : 400;
      const message = errorMessages[failure.code];
      const response = json({ error: failure.code, message, retryAfter: failure.retryAfter }, status);
      if (failure.retryAfter) response.headers.set("Retry-After", String(failure.retryAfter));
      return response;
    }
  };
}
