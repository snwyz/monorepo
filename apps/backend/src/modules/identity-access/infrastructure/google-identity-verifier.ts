import { OAuth2Client } from "google-auth-library";
import { AuthError, maskEmail, normalizeEmail } from "../domain/model";
import type { GoogleIdentityVerifier } from "../domain/ports";
import { constantTimeEqual } from "./cryptography";
import { createGoogleCertificateProvider } from "./google-certificate-provider";

export function createGoogleIdentityVerifier(clientId: string, relayKey?: string): GoogleIdentityVerifier {
  const client = new OAuth2Client({ clientId });
  const certificates = relayKey ? createGoogleCertificateProvider(relayKey) : undefined;
  // 直连与中继均由 Google 官方库在后端执行验签。
  client.transporter.defaults = { ...client.transporter.defaults, timeout: 5000, retry: false };
  return {
    async verify(credential, nonce) {
      if (!clientId) throw new AuthError("google-failed");
      try {
        const header = JSON.parse(Buffer.from(credential.split(".")[0], "base64url").toString("utf8"));
        if (header.alg !== "RS256" || typeof header.kid !== "string") throw new Error("Google 签名格式错误");
        const ticket = certificates
          ? await client.verifySignedJwtWithCertsAsync(credential, await certificates(), clientId, ["accounts.google.com", "https://accounts.google.com"])
          : await client.verifyIdToken({ idToken: credential, audience: clientId });
        const payload = ticket.getPayload() as (ReturnType<typeof ticket.getPayload> & { nonce?: string }) | undefined;
        if (!payload || typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 255 || !Number.isSafeInteger(payload.exp) || payload.exp * 1000 <= Date.now() ||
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
