import { describe, it, expect, vi } from "vitest";
import { authorize, consumeQuota, quotaKeys, readPolicy } from "./quota";
const policy = { account: "shared", intervalMs: 400, daily: 1000, perMinute: 30 };
describe("供应商共享额度", () => {
  it("凭据严格验证且不接受多值或非 ASCII", () => {
    expect(authorize("a".repeat(64), "a".repeat(64))).toBe(true);
    expect(authorize("中".repeat(64), "a".repeat(64))).toBe(false);
    expect(authorize("b".repeat(64), "a".repeat(64))).toBe(false);
  });
  it("缺少配置、未知供应商和无界策略拒绝", () => {
    expect(() => readPolicy("arbitrary", {})).toThrow();
    expect(() => readPolicy("amap", {})).toThrow();
    expect(() => readPolicy("amap", { SUPPLIER_QUOTA_POLICIES: JSON.stringify({ amap: { ...policy, intervalMs: 0 } }) })).toThrow();
  });
  it("多个实例和不同主体共享账户窗口，主体键不含原始 IP", () => {
    const a = quotaKeys("amap", policy, "1.2.3.4", "a");
    const b = quotaKeys("amap", policy, "1.2.3.5", "a");
    expect(a.slice(0, 2)).toEqual(b.slice(0, 2)); expect(a[2]).not.toBe(b[2]); expect(a.join()).not.toContain("1.2.3.4");
  });
  it("每次调用消耗额度，保留重试秒数，异常拒绝", async () => {
    const redis = { eval: vi.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(1200).mockResolvedValueOnce(-1).mockRejectedValueOnce(new Error("断连")) };
    expect(await consumeQuota(redis, "amap", policy, "1.2.3.4", "a")).toBe(0);
    expect(await consumeQuota(redis, "amap", policy, "1.2.3.4", "a")).toBe(2);
    await expect(consumeQuota(redis, "amap", policy, "1.2.3.4", "a")).rejects.toThrow();
    await expect(consumeQuota(redis, "amap", policy, "1.2.3.4", "a")).rejects.toThrow();
    expect(redis.eval).toHaveBeenCalledTimes(4);
  });
});
