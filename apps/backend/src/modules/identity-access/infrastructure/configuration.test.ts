import { describe, expect, it } from "vitest";
import { readIdentityConfiguration } from "./configuration";
const valid = { AUTH_ENABLED: "1", AUTH_ORIGIN: "http://localhost:3000", AUTH_NAMESPACE: "roadbook-test", AUTH_HMAC_KEY: "1".repeat(64), AUTH_ENCRYPTION_KEY: "2".repeat(64), AUTH_DATABASE_URL: "postgresql://test", AUTH_REDIS_URL: "redis://test", NODE_ENV: "development" as const };
describe("认证配置门禁", () => {
  it("默认关闭；缺少依赖不启用模拟认证", () => {
    expect(() => readIdentityConfiguration({})).toThrow();
    expect(() => readIdentityConfiguration({ ...valid, AUTH_REDIS_URL: undefined })).toThrow();
  });
  it("拒绝弱密钥、重复用途密钥、非法额度和生产 HTTP", () => {
    for (const overrides of [{ AUTH_HMAC_KEY: "weak" }, { AUTH_ENCRYPTION_KEY: valid.AUTH_HMAC_KEY }, { AUTH_EMAIL_DAILY_LIMIT: "Infinity" }, { NODE_ENV: "production" as const }]) expect(() => readIdentityConfiguration({ ...valid, ...overrides })).toThrow();
    expect(() => readIdentityConfiguration({ ...valid, AUTH_HMAC_KEY: "ab".repeat(32), AUTH_ENCRYPTION_KEY: "AB".repeat(32) })).toThrow();
  });
  it("启用发信必须具备发信凭据", () => {
    expect(readIdentityConfiguration(valid).mail.enabled).toBe(false);
    expect(() => readIdentityConfiguration({ ...valid, AUTH_EMAIL_ENABLED: "1" })).toThrow();
  });
});
