import { randomUUID } from "node:crypto";
import type Redis from "ioredis";
import { acquireSupplierPermit, reportSupplierOutcome, protectionKeys } from "./protection";
import type { Policy } from "./quota";
export interface TeslaSnapshot { payload: unknown; fetchedAt: string; stale: boolean }
export class SupplierDataError extends Error { constructor(readonly status = 503, readonly retryAfter = 5) { super("外部数据暂不可用"); } }
const RELEASE = `if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0`;
const SAVE = `
if redis.call('GET', KEYS[3]) ~= ARGV[1] then return 0 end
local now = redis.call('TIME'); local ms = now[1]*1000 + math.floor(now[2]/1000)
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ms-tonumber(ARGV[3]))
redis.call('ZADD', KEYS[2], ms, KEYS[1]); redis.call('PEXPIRE', KEYS[2], ARGV[3])
local excess = redis.call('ZCARD', KEYS[2])-tonumber(ARGV[4])
if excess > 0 then
 local old = redis.call('ZRANGE', KEYS[2], 0, excess-1)
 for _, key in ipairs(old) do redis.call('DEL', key); redis.call('ZREM', KEYS[2], key) end
end
return 1
`;
async function readBoundedJson(response: Response, max: number): Promise<unknown> {
  if (!response.ok || !response.body) throw new SupplierDataError(response.status === 429 ? 429 : 503);
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let bytes = 0;
  try { while (true) { const { value, done } = await reader.read(); if (done) break; bytes += value.byteLength; if (bytes > max) throw new SupplierDataError(); chunks.push(value); } }
  finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
function validate(payload: unknown, id?: string) {
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
  const numeric = (value: unknown) => (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) && Number.isFinite(Number(value)) && Number(value) >= 0;
  if (id) {
    if (!record(payload) || String(payload.trtid) !== id || (!numeric(payload.allChargerCount) && !numeric(payload.maxPowerKW) && !(typeof payload.siteUsabilityArchetype === "string" && payload.siteUsabilityArchetype.trim()))) throw new SupplierDataError();
  } else if (!Array.isArray(payload) || !payload.some(item => record(item) && typeof item.location_id === "string" && /^[a-zA-Z0-9_-]+$/.test(item.location_id) &&
    typeof item.qq_lat === "number" && Number.isFinite(item.qq_lat) && Math.abs(item.qq_lat) <= 85 &&
    typeof item.qq_lng === "number" && Number.isFinite(item.qq_lng) && Math.abs(item.qq_lng) <= 180 && (item.qq_lat !== 0 || item.qq_lng !== 0) &&
    Array.isArray(item.data) && item.data.some(entry => record(entry) && entry.location_type === "supercharger" && typeof entry.title === "string" && entry.title.trim()))) throw new SupplierDataError();
}
export async function getSharedTeslaData(redis: Redis, policy: Policy, namespace: string, ip: string, gatewayKey: string, id?: string, transport: typeof fetch = fetch): Promise<TeslaSnapshot> {
  if (!/^[a-z0-9-]{1,48}$/.test(namespace) || (id !== undefined && !/^\d{1,12}$/.test(id))) throw new SupplierDataError(400);
  const prefix = `supplier:{tesla-${policy.account}}:cache:${namespace}:v1`;
  const key = `${prefix}:${id ? `details:${id}` : "directory"}`;
  const lock = `${key}:lock`; const token = randomUUID();
  const freshMs = id ? 30000 : 21600000; const maxMs = id ? 30000 : 86400000;
  const metrics = protectionKeys("tesla", policy).metrics;
  const metric = async (name: string) => { await redis.hincrby(metrics, name, 1); await redis.expire(metrics, 172800); };
  let cached: TeslaSnapshot | undefined;
  const raw = await redis.get(key);
  if (raw) {
    try {
      const value = JSON.parse(raw) as TeslaSnapshot; const age = Date.now() - Date.parse(value.fetchedAt);
      validate(value.payload, id);
      if (Number.isFinite(age) && age >= 0 && age < maxMs) cached = { ...value, stale: age >= freshMs };
    } catch { /* 损坏缓存不作为成功数据。 */ }
  }
  if (cached && !cached.stale) { await metric("cache_hit"); return cached; }
  if (await redis.get(`${key}:retry`)) { if (cached) { await metric("cache_stale"); return cached; } throw new SupplierDataError(); }
  if (!await redis.set(lock, token, "PX", 20000, "NX")) { if (cached) { await metric("cache_stale"); return cached; } throw new SupplierDataError(503, 2); }
  try {
    await metric("cache_miss");
    const permit = await acquireSupplierPermit(redis, "tesla", policy, ip, gatewayKey);
    if (!permit.token) throw new SupplierDataError(permit.status, permit.retryAfter);
    const url = id ? `https://apigateway-socialconnect-api.tesla.cn/ext/v1/site/details?trtid=${id}&ctype=s` : "https://apigateway-socialconnect-api.tesla.cn/ext/v2/findus/get";
    let payload: unknown;
    try {
      payload = await readBoundedJson(await transport(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000), headers: { Accept: "application/json" } }), id ? 262144 : 8388608);
      validate(payload, id);
    } catch (error) { await reportSupplierOutcome(redis, "tesla", policy, permit.token, "failure").catch(() => undefined); throw error; }
    await reportSupplierOutcome(redis, "tesla", policy, permit.token, "success").catch(() => undefined);
    const snapshot = { payload, fetchedAt: new Date().toISOString(), stale: false };
    await redis.eval(SAVE, 3, key, `${prefix}:${id ? "details" : "directory"}:index`, lock, token, JSON.stringify(snapshot), maxMs, id ? 64 : 1);
    return snapshot;
  } catch (error) {
    await redis.set(`${key}:retry`, "1", "EX", id ? 5 : 60).catch(() => undefined);
    if (cached) { await metric("cache_stale"); return cached; }
    throw error;
  } finally { await redis.eval(RELEASE, 1, lock, token).catch(() => undefined); }
}
