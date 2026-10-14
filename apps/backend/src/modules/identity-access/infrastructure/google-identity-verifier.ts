import { OAuth2Client } from "google-auth-library";
import { AuthError } from "../domain/model";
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
        return { subject: payload.sub, displayName: (payload.name ?? "旅行者").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 100) || "旅行者" };
      } catch { throw new AuthError("google-failed"); }
    },
  };
}
