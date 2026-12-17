import { createPrivateKey, sign, X509Certificate } from "node:crypto";

const certificateUrl = "https://www.googleapis.com/oauth2/v1/certs";
const maxLifetime = 6 * 60 * 60 * 1000;

async function fetchCertificates(transport: typeof fetch, signingKey: string) {
  const key = createPrivateKey({ key: Buffer.from(signingKey, "base64"), format: "der", type: "pkcs8" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("公钥中继签名配置无效");
  const response = await transport(certificateUrl, {
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error("无法获取 Google 证书");
  const control = response.headers.get("cache-control") ?? "";
  const ttl = Number(control.match(/(?:^|,)\s*max-age=(\d+)\b/i)?.[1]);
  const age = Number(response.headers.get("age") ?? "0");
  const now = Date.now();
  const date = Date.parse(response.headers.get("date") ?? "");
  const issued = Math.min(Number.isFinite(date) ? date : now, now - age * 1000);
  let expiresAt = Math.min(issued + ttl * 1000, now + maxLifetime);
  if (!Number.isSafeInteger(ttl) || !Number.isSafeInteger(age) || age < 0 || /no-store|no-cache/i.test(control)) {
    throw new Error("无法确认 Google 证书有效期");
  }

  const raw = await response.text();
  if (raw.length > 65536) throw new Error("证书响应过大");
  const certs: Record<string, string> = JSON.parse(raw);
  if (!certs || !Object.keys(certs).length || Object.keys(certs).length > 12) throw new Error("证书集无效");
  for (const [id, pem] of Object.entries(certs)) {
    if (!/^[a-f0-9]{16,128}$/.test(id) || typeof pem !== "string") throw new Error("证书格式无效");
    const cert = new X509Certificate(pem);
    if (cert.publicKey.asymmetricKeyType !== "rsa" || Date.parse(cert.validFrom) > now) throw new Error("证书无效");
    expiresAt = Math.min(expiresAt, Date.parse(cert.validTo));
  }
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) throw new Error("证书已到期");
  const body = JSON.stringify({ expiresAt, certs });
  return { expiresAt, body, signature: sign(null, Buffer.from(body), key).toString("base64url") };
}

// 只请求固定的 Google 公钥地址。用户请求中的地址、标头、Cookie 和令牌均不转发。
export function createGoogleCertificateRelay(transport: typeof fetch = fetch) {
  let cached: Awaited<ReturnType<typeof fetchCertificates>> | undefined;
  let pending: ReturnType<typeof fetchCertificates> | undefined;
  return async function respond(signingKey: string | undefined) {
    const headers = new Headers({ "Cache-Control": "private, no-store", "Content-Type": "application/json" });
    if (!signingKey) return new Response(null, { status: 503, headers });
    try {
      if (!cached || cached.expiresAt <= Date.now()) {
        pending ??= fetchCertificates(transport, signingKey).finally(() => { pending = undefined; });
        cached = await pending;
      }
      headers.set("X-Roadbook-Certificate-Signature", cached.signature);
      return new Response(cached.body, { headers });
    } catch {
      return new Response(null, { status: 503, headers });
    }
  };
}
