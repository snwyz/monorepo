import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { NestFactory } from "@nestjs/core";
import { describe, it, expect, vi } from "vitest";
import { AppModule } from "../../app.module";
import { closeSupplierRedis } from "./redis-runtime";
import { closeAuthenticationRuntime } from "../identity-access/infrastructure/create-authentication-runtime";
// 仅用运行角色读取现有身份表，不写业务数据、不建库。
describe.skipIf(process.env.SUPPLIER_LOCAL_REDIS_TEST !== "1")("真实依赖就绪 HTTP", () => {
  it("存活、授权、额度、指标及 DB/Redis 故障返回正确状态", async () => {
    const values = { AUTH_ENABLED: "1", AUTH_EMAIL_ENABLED: "0", AUTH_ORIGIN: "http://localhost:3000", AUTH_NAMESPACE: "readiness-test", AUTH_HMAC_KEY: "1".repeat(64), AUTH_ENCRYPTION_KEY: "2".repeat(64), HEALTH_GATEWAY_KEY: "a".repeat(64), AUTH_DATABASE_URL: "postgresql://roadbook_runtime:rb_runtime_dev_only@127.0.0.1:15432/roadbook_dev", AUTH_REDIS_URL: "redis://:rb_redis_dev_only@127.0.0.1:16379/0" };
    Object.assign(values, { SUPPLIER_GATEWAY_KEY: "b".repeat(64), SUPPLIER_REDIS_URL: "redis://:rb_redis_dev_only@127.0.0.1:16379/0", SUPPLIER_QUOTA_POLICIES: JSON.stringify({ amap: { account: `http-test-${randomUUID()}`, intervalMs: 1000, daily: 10, perMinute: 10 } }) });
    Object.entries(values).forEach(([k, v]) => vi.stubEnv(k, v));
    const app = await NestFactory.create(AppModule, { bodyParser: false, logger: false });
    app.setGlobalPrefix("api");
    try {
      await app.listen(0, "127.0.0.1"); const base = await app.getUrl();
      expect((await fetch(`${base}/api/health`)).status).toBe(200);
      expect((await fetch(`${base}/api/health/ready`)).status).toBe(403);
      const options = { headers: { "x-roadbook-health-key": values.HEALTH_GATEWAY_KEY } };
      expect((await fetch(`${base}/api/health/ready`, options)).status).toBe(200);
      expect((await fetch(`${base}/api/supplier-usage/amap`, { method: "POST" })).status).toBe(403);
      const quota = { method: "POST", headers: { "x-roadbook-quota-key": "b".repeat(64), "x-roadbook-client-ip": "127.0.0.1" } };
      expect((await fetch(`${base}/api/supplier-usage/ready`, { headers: quota.headers })).status).toBe(204);
      vi.stubEnv("SUPPLIER_QUOTA_POLICIES", "{}");
      expect((await fetch(`${base}/api/supplier-usage/ready`, { headers: quota.headers })).status).toBe(503);
      vi.stubEnv("SUPPLIER_QUOTA_POLICIES", (values as Record<string, string>).SUPPLIER_QUOTA_POLICIES);
      const allowed = await fetch(`${base}/api/supplier-usage/amap`, quota);
      expect(allowed.status).toBe(204);
      expect((await fetch(`${base}/api/supplier-usage/amap/outcome`, { method: "POST", headers: { ...quota.headers, "x-roadbook-quota-permit": allowed.headers.get("x-roadbook-quota-permit")!, "x-roadbook-outcome": "success" } })).status).toBe(204);
      expect((await fetch(`${base}/api/supplier-usage/amap/metrics`)).status).toBe(403);
      const metrics = await fetch(`${base}/api/supplier-usage/amap/metrics`, options);
      expect(metrics.status).toBe(200); expect((await metrics.json()).counters.success).toBe("1");
      const limited = await fetch(`${base}/api/supplier-usage/amap`, quota);
      expect(limited.status).toBe(429); expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
      await closeAuthenticationRuntime(); vi.stubEnv("AUTH_DATABASE_URL", "postgresql://invalid:invalid@127.0.0.1:1/unavailable");
      const failed = await fetch(`${base}/api/health/ready`, options);
      expect(failed.status).toBe(503); expect(await failed.text()).not.toContain("postgresql");
      closeSupplierRedis(); vi.stubEnv("SUPPLIER_REDIS_URL", "redis://127.0.0.1:1");
      expect((await fetch(`${base}/api/supplier-usage/amap`, quota)).status).toBe(503);
    } finally { await app.close(); vi.unstubAllEnvs(); }
  });
});
