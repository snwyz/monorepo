import { generateKeyPairSync, sign, X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";
import { afterEach, expect, it, vi } from "vitest";
import { createGoogleCertificateProvider } from "./google-certificate-provider";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const key = publicKey.export({ type: "spki", format: "der" }).toString("base64");
const certs = { ["a".repeat(40)]: rootCertificates.find(pem => {
  const cert = new X509Certificate(pem);
  return cert.publicKey.asymmetricKeyType === "rsa" && Date.parse(cert.validTo) > Date.now() + 86400000 && Date.parse(cert.validFrom) < Date.now();
}) };
function sample(lifetime = 10000, tamper = false) {
  const body = JSON.stringify({ certs, expiresAt: Date.now() + lifetime });
  return new Response(body + (tamper ? " " : ""), { headers: {
    "X-Roadbook-Certificate-Signature": sign(null, Buffer.from(body), privateKey).toString("base64url"),
  } });
}
afterEach(() => { vi.useRealTimers(); });
it("只从固定域名加载，缓存到期后不可使用旧公钥", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn(async () => sample());
  const read = createGoogleCertificateProvider(key, fetcher);
  expect(await Promise.all([read(), read()])).toEqual([certs, certs]);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledWith("https://qqmap.app/api/identity/google-certificates", expect.objectContaining({ redirect: "error" }));
  vi.advanceTimersByTime(10001);
  fetcher.mockRejectedValueOnce(new Error("离线"));
  await expect(read()).rejects.toThrow();
  await expect(read()).resolves.toEqual(certs);
});
it("拒绝被改写的证书、过期响应、异常长有效期和缺少签名的响应", async () => {
  for (const response of [sample(30000, true), sample(-1), sample(86400000), Response.json({ certs })]) {
    await expect(createGoogleCertificateProvider(key, async () => response)()).rejects.toThrow();
  }
});
