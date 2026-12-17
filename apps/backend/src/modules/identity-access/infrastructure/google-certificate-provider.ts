import { createPublicKey, verify, X509Certificate } from "node:crypto";

const relayUrl = "https://qqmap.app/api/identity/google-certificates";
type CertificateSet = { expiresAt: number; certs: Record<string, string> };

async function download(verificationKey: string, transport: typeof fetch): Promise<CertificateSet> {
  const key = createPublicKey({ key: Buffer.from(verificationKey, "base64"), type: "spki", format: "der" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("公钥中继验证配置无效");
  const response = await transport(relayUrl, {
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(7500),
  });
  const signature = response.headers.get("x-roadbook-certificate-signature");
  if (!response.ok || !signature) throw new Error("公钥中继不可用");
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > 65536 || !verify(null, body, key, Buffer.from(signature, "base64url"))) {
    throw new Error("公钥中继签名无效");
  }
  const { expiresAt, certs }: CertificateSet = JSON.parse(body.toString("utf8"));
  const now = Date.now();
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 6 * 3600_000 + 60_000 ||
      !certs || !Object.keys(certs).length || Object.keys(certs).length > 12) throw new Error("公钥集无效");
  for (const [id, pem] of Object.entries(certs)) {
    if (!/^[a-f0-9]{16,128}$/.test(id) || typeof pem !== "string") throw new Error("证书格式无效");
    const cert = new X509Certificate(pem);
    if (cert.publicKey.asymmetricKeyType !== "rsa" || Date.parse(cert.validFrom) > now || Date.parse(cert.validTo) < expiresAt) {
      throw new Error("证书已失效");
    }
  }
  return { expiresAt, certs };
}

// 同一实例并发登录只刷新一次。到期后连接失败绝不回退到过期公钥。
export function createGoogleCertificateProvider(verificationKey: string, transport: typeof fetch = fetch) {
  let cached: CertificateSet | undefined;
  let pending: Promise<CertificateSet> | undefined;
  return async () => {
    if (!cached || cached.expiresAt <= Date.now()) {
      pending ??= download(verificationKey, transport).finally(() => { pending = undefined; });
      cached = await pending;
    }
    return cached.certs;
  };
}
