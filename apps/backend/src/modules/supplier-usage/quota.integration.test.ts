import { it, expect } from "vitest";
import Redis from "ioredis";
import { randomUUID } from "node:crypto";
import { consumeQuota, quotaKeys } from "./quota";
it.skipIf(process.env.SUPPLIER_LOCAL_REDIS_TEST !== "1")("真实 Redis：双客户端并发仅放行一次，拒绝不额外消耗，测试键自动过期", async () => {
  const options = { host: "127.0.0.1", port: 16379, password: "rb_redis_dev_only", maxRetriesPerRequest: 0 };
  const clients = [new Redis(options), new Redis(options)];
  const policy = { account: `test-${randomUUID()}`, intervalMs: 10000, daily: 10, perMinute: 10 };
  const keys = quotaKeys("amap", policy, "127.0.0.1", "test");
  try {
    await Promise.all(clients.map(client => client.ping()));
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => consumeQuota(clients[i % 2], "amap", policy, "127.0.0.1", "test")));
    expect(results.filter(value => value === 0)).toHaveLength(1);
    expect(await clients[0].mget(...keys)).toEqual(["1", "1", "1"]);
    expect(await clients[0].pttl(keys[1])).toBeGreaterThan(0);
  } finally {
    // 仅缩短本测试唯一命名空间的 TTL，不触碰已有键或业务数据。
    await Promise.all(keys.map(key => clients[0].pexpire(key, 1000)));
    clients.forEach(client => client.disconnect());
  }
});
