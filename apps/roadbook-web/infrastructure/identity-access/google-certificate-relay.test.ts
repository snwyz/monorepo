import { generateKeyPairSync, verify, X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";
import { afterEach, expect, it, vi } from "vitest";
import { createGoogleCertificateRelay } from "./google-certificate-relay";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const secret = privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
const rsa = rootCertificates.find(pem => {
  const cert = new X509Certificate(pem);
  return cert.publicKey.asymmetricKeyType === "rsa" && Date.parse(cert.validTo) > Date.now() + 86400000 && Date.parse(cert.validFrom) < Date.now();
});
function upstream(age = "5") {
  return Response.json({ ["1".repeat(40)]: rsa }, { headers: { "Cache-Control": "public, max-age=60, must-revalidate", age } });
}
afterEach(() => { vi.useRealTimers(); });

it("并发取钥合并并扣减 Age，只对固定上游返回的有效证书签名", async () => {
  vi.useFakeTimers();
  const transport = vi.fn(async () => upstream());
  const relay = createGoogleCertificateRelay(transport);
  const [response] = await Promise.all([relay(secret), relay(secret)]);
  expect(transport).toHaveBeenCalledOnce();
  expect(transport).toHaveBeenCalledWith("https://www.googleapis.com/oauth2/v1/certs", expect.objectContaining({ redirect: "error" }));
  const body = await response.text();
  expect(verify(null, Buffer.from(body), publicKey, Buffer.from(response.headers.get("X-Roadbook-Certificate-Signature")!, "base64url"))).toBe(true);
  expect(JSON.parse(body).expiresAt).toBe(Date.now() + 55000);
  vi.advanceTimersByTime(55001);
  transport.mockRejectedValueOnce(new Error("离线"));
  expect((await relay(secret)).status).toBe(503);
  expect((await relay(secret)).status).toBe(200);
});
it("未配置、过期、重定向、非证书和无缓存时限均不签发", async () => {
  const transport = vi.fn(async () => upstream("60"));
  const relay = createGoogleCertificateRelay(transport);
  expect((await relay(undefined)).status).toBe(503);
  expect(transport).not.toHaveBeenCalled();
  for (const res of [upstream("60"), new Response(null, { status: 302 }), Response.json({}), Response.json({ ["2".repeat(40)]: "bad" }, { headers: { "cache-control": "max-age=10" } })]) {
    transport.mockResolvedValueOnce(res);
    expect((await relay(secret)).status).toBe(503);
  }
});
