import { OAuth2Client } from "google-auth-library";
import { AuthError, maskEmail, normalizeEmail } from "../domain/model";
import type { GoogleIdentityVerifier } from "../domain/ports";
import { constantTimeEqual } from "./cryptography";

export function createGoogleIdentityVerifier(clientId: string): GoogleIdentityVerifier {
  const client = new OAuth2Client({ clientId });
  // 公钥由官方客户端缓存；网络请求有界，不使用 tokeninfo 作为生产验签。
  client.transporter.defaults = { ...client.transporter.defaults, timeout: 5000, retry: false };
  return {
    async verify(credential, nonce) {
      if (!clientId) throw new AuthError("google-failed");
      try {
        const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
        const payload = ticket.getPayload() as (ReturnType<typeof ticket.getPayload> & { nonce?: string }) | undefined;
        if (!payload || typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 255 || !payload.exp || payload.exp * 1000 <= Date.now() ||
            !payload.nonce || !constantTimeEqual(payload.nonce, nonce)) throw new Error("Google 身份验证失败");
        // 邮箱只作展示。缺失、未验证或格式不支持时仍以已验签的 sub 登录。
        let maskedEmail: string | undefined;
        if (payload.email_verified === true && payload.email) {
          try { maskedEmail = maskEmail(normalizeEmail(payload.email)); }
          catch { /* 不记录个人资料。 */ }
        }
        return { subject: payload.sub, ...(maskedEmail ? { maskedEmail } : {}), displayName: (payload.name ?? "旅行者").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 100) || "旅行者" };
      } catch { throw new AuthError("google-failed"); }
    },
  };
}
