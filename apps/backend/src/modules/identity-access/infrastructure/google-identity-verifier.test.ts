import { generateKeyPairSync, createSign } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as provider from "./google-certificate-provider";
import { createGoogleIdentityVerifier } from "./google-identity-verifier";

// 本地生成的测试签名、公钥，替代 Google 公钥请求；不连接 Google 账号。
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
function token(overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-key" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ iss: "https://accounts.google.com", aud: "test-client", sub: "stable-subject", name: "旅行者", iat: now - 1, exp: now + 3600, nonce: "browser-nonce", ...overrides })).toString("base64url");
  const content = `${header}.${payload}`;
  return `${content}.${createSign("RSA-SHA256").update(content).sign(pair.privateKey).toString("base64url")}`;
}
beforeEach(() => {
  vi.spyOn(OAuth2Client.prototype, "getFederatedSignonCertsAsync").mockResolvedValue({ certs: { "test-key": pair.publicKey.export({ type: "spki", format: "pem" }).toString() }, format: "PEM" } as Awaited<ReturnType<OAuth2Client["getFederatedSignonCertsAsync"]>>);
});
afterEach(() => vi.restoreAllMocks());
describe("Google 官方验签与浏览器 nonce", () => {
  it("仅将 Google 已验证的规范地址交给登录用例", async () => {
    const verifier = createGoogleIdentityVerifier("test-client");
    const identity = { subject: "stable-subject", displayName: "旅行者" };
    const email = "sample@example.com";
    await expect(verifier.verify(token({ email: email.toUpperCase(), email_verified: true }), "browser-nonce"))
      .resolves.toEqual({ ...identity, verifiedEmail: email });
    for (const payload of [{ email }, { email, email_verified: false }, { email: "invalid", email_verified: true }]) {
      await expect(verifier.verify(token(payload), "browser-nonce")).resolves.toEqual(identity);
    }
  });
  it("缺少邮箱时只返回稳定 subject 和显示名", async () => {
    await expect(createGoogleIdentityVerifier("test-client").verify(token(), "browser-nonce")).resolves.toEqual({ subject: "stable-subject", displayName: "旅行者" });
  });
  it.each([{ aud: "other-client" }, { iss: "https://evil.example" }, { exp: Math.floor(Date.now() / 1000) - 1 }, { nonce: "other-browser" }, { nonce: undefined }])("拒绝错误受众、发行方、过期和 nonce：%s", async overrides => {
    await expect(createGoogleIdentityVerifier("test-client").verify(token(overrides), "browser-nonce")).rejects.toMatchObject({ code: "google-failed" });
  });
  it("拒绝被篡改的签名", async () => {
    const parts = token().split(".");
    parts[2] = "A".repeat(parts[2].length);
    await expect(createGoogleIdentityVerifier("test-client").verify(parts.join("."), "browser-nonce")).rejects.toMatchObject({ code: "google-failed" });
  });
});

it("中继模式使用官方库检查签名、受众、发行方、有效期及 nonce，不直连供应商", async () => {
  const certs = { "test-key": pair.publicKey.export({ type: "spki", format: "pem" }).toString() };
  vi.spyOn(provider, "createGoogleCertificateProvider").mockReturnValue(async () => certs);
  const verifier = createGoogleIdentityVerifier("test-client", "relay");
  await expect(verifier.verify(token(), "browser-nonce")).resolves.toMatchObject({ subject: "stable-subject" });
  for (const invalid of [token({ aud: "other-client" }), token({ iss: "other" }), token({ nonce: "other" }), token({ exp: 1 }), token().replace(/\.[^.]+$/, ".aaaa")]) {
    await expect(verifier.verify(invalid, "browser-nonce")).rejects.toMatchObject({ code: "google-failed" });
  }
  expect(OAuth2Client.prototype.getFederatedSignonCertsAsync).not.toHaveBeenCalled();
});
