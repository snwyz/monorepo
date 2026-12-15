import { describe, expect, it } from "vitest";
import Redis from "ioredis";
import { randomUUID } from "node:crypto";
import { acquireSupplierPermit, reportSupplierOutcome, protectionKeys } from "./protection";
import { getSharedTeslaData } from "./tesla-cache";
const delay = () => new Promise(resolve => setTimeout(resolve, 5));
describe.skipIf(process.env.SUPPLIER_LOCAL_REDIS_TEST !== "1")("共享保护与缓存真实 Redis", () => {
 async function run(test: (clients: Redis[], policy: { account: string; intervalMs: number; daily: number; perMinute: number }) => Promise<void>) {
  const clients = [0, 1].map(() => new Redis({ host: "127.0.0.1", port: 16379, password: "rb_redis_dev_only", maxRetriesPerRequest: 0 }));
  const policy = { account: `test-${randomUUID()}`, intervalMs: 1, daily: 1000, perMinute: 1000 };
  try { await Promise.all(clients.map(c => c.ping())); await test(clients, policy); }
  finally { let cursor = "0"; do { const result = await clients[0].scan(cursor, "MATCH", `supplier:*${policy.account}*`, "COUNT", 100); cursor = result[0]; await Promise.all(result[1].map(key => clients[0].pexpire(key, 1000))); } while (cursor !== "0"); clients.forEach(c => c.disconnect()); }
 }
 it("五次失败打开熔断，旧回执不能关闭，半开仅放一个探针且成功恢复", async () => run(async (clients, policy) => {
  const permits = [];
  for (let i = 0; i < 6; i++) { await delay(); const permit = await acquireSupplierPermit(clients[i % 2], "amap", policy, "127.0.0.1", "key"); expect(permit.status).toBe(204); permits.push(permit.token!); }
  for (const token of permits.slice(0, 5)) await reportSupplierOutcome(clients[0], "amap", policy, token, "failure");
  const keys = protectionKeys("amap", policy);
  expect((await acquireSupplierPermit(clients[1], "amap", policy, "127.0.0.1", "key")).status).toBe(503);
  await reportSupplierOutcome(clients[1], "amap", policy, permits[5], "success");
  expect(Number(await clients[0].hget(keys.state, "until"))).toBeGreaterThan(Date.now());
  await clients[0].hset(keys.state, "until", Date.now() - 1);
  const probe = await acquireSupplierPermit(clients[0], "amap", policy, "127.0.0.1", "key"); expect(probe.status).toBe(204);
  await delay(); expect((await acquireSupplierPermit(clients[1], "amap", policy, "127.0.0.2", "key")).status).toBe(503);
  await reportSupplierOutcome(clients[1], "amap", policy, probe.token!, "success");
  const metrics = await clients[0].hgetall(keys.metrics); expect(metrics.failure).toBe("5"); expect(metrics.circuit_opened).toBe("1");
  await reportSupplierOutcome(clients[0], "amap", policy, probe.token!, "failure"); expect(await clients[0].hget(keys.metrics, "failure")).toBe("5");
  await delay(); expect((await acquireSupplierPermit(clients[0], "amap", policy, "127.0.0.1", "key")).status).toBe(204);
 }));
 it("不同实例命中共享目录，不重复回源；旧时间不被重新标为新数据", async () => run(async (clients, policy) => {
   let calls = 0; const payload = [{ trt_id: "1", location_id: "synthetic", qq_lat: 30, qq_lng: 120, data: [{ location_type: "supercharger", title: "合成站点" }] }];
   const fetcher = async () => { calls++; return Response.json(payload); };
   const first = await getSharedTeslaData(clients[0], policy, "test", "127.0.0.1", "key", undefined, fetcher);
   const second = await getSharedTeslaData(clients[1], policy, "test", "127.0.0.1", "key", undefined, fetcher);
   expect(calls).toBe(1); expect(second.fetchedAt).toBe(first.fetchedAt);
   const cacheKey = `supplier:{tesla-${policy.account}}:cache:test:v1:directory`;
   const old = { ...first, fetchedAt: new Date(Date.now() - 7 * 3600000).toISOString() };
   await clients[0].set(cacheKey, JSON.stringify(old), "EX", 60);
   const stale = await getSharedTeslaData(clients[1], policy, "test", "127.0.0.1", "key", undefined, async () => { throw new Error("供应商断连"); });
   expect(stale.stale).toBe(true); expect(stale.fetchedAt).toBe(old.fetchedAt);
   await clients[0].set(cacheKey, JSON.stringify({ ...old, fetchedAt: new Date(Date.now() - 25 * 3600000).toISOString() }), "EX", 60);
   await expect(getSharedTeslaData(clients[1], policy, "test", "127.0.0.1", "key", undefined, fetcher)).rejects.toThrow();
 }));
 it("详情共享缓存容量有界，过量回源不会积累无限数据键", async () => run(async (clients, policy) => {
   for (let i = 1; i <= 66; i++) { await delay(); await getSharedTeslaData(clients[i % 2], policy, "test", "127.0.0.1", "key", String(i), async () => Response.json({ trtid: String(i), allChargerCount: 10 })); }
   const prefix = `supplier:{tesla-${policy.account}}:cache:test:v1:details`;
   expect(await clients[0].zcard(`${prefix}:index`)).toBe(64); expect(await clients[0].get(`${prefix}:1`)).toBeNull();
 }));
 it("缓存填充锁合并并发回源，空缓存竞争返回有界重试", async () => run(async (clients, policy) => {
   let started!: () => void; const loading = new Promise<void>(resolve => { started = resolve; });
   let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve; }); let calls = 0;
   const fetcher = async () => { calls++; started(); await hold; return Response.json({ trtid: "9", allChargerCount: 10 }); };
   const first = getSharedTeslaData(clients[0], policy, "test", "127.0.0.1", "key", "9", fetcher);
   await loading;
   try { await expect(getSharedTeslaData(clients[1], policy, "test", "127.0.0.2", "key", "9", fetcher)).rejects.toMatchObject({ status: 503, retryAfter: 2 }); }
   finally { release(); }
   const snapshot = await first;
   expect((await getSharedTeslaData(clients[1], policy, "test", "127.0.0.2", "key", "9", fetcher)).fetchedAt).toBe(snapshot.fetchedAt); expect(calls).toBe(1);
 }));

});
