import { describe, expect, it, vi } from "vitest";
import type Redis from "ioredis";
import { createRedisLoginRateLimiter } from "./redis-login-rate-limiter";

describe("共享限流适配器", () => {
  it("全部维度以相同 Redis Cluster 分片的一次原子操作提交", async () => {
    const evalCall = vi.fn().mockResolvedValue(0);
    await createRedisLoginRateLimiter({ eval: evalCall } as unknown as Redis, "test").consume([{ key: "email", limit: 1, windowMs: 60000 }, { key: "global", limit: 200, windowMs: 86400000 }]);
    expect(evalCall).toHaveBeenCalledTimes(1);
    expect(evalCall.mock.calls[0].slice(1)).toEqual([2, "identity:{test}:email", "identity:{test}:global", 1, 60000, 200, 86400000]);
  });
  it("拒绝时返回服务端等待时间，断连时关闭请求", async () => {
    const evalCall = vi.fn().mockResolvedValueOnce(59999).mockRejectedValueOnce(new Error("connection lost"));
    const limiter = createRedisLoginRateLimiter({ eval: evalCall } as unknown as Redis, "test");
    const rule = [{ key: "key", limit: 1, windowMs: 60000 }];
    await expect(limiter.consume(rule)).rejects.toMatchObject({ code: "rate-limited", retryAfter: 60 });
    await expect(limiter.consume(rule)).rejects.toMatchObject({ code: "unavailable" });
  });
});
