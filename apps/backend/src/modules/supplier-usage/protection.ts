import { randomUUID } from "node:crypto";
import type Redis from "ioredis";
import { quotaKeys, type Policy } from "./quota";
const ACQUIRE = `
local now = redis.call('TIME'); local ms = now[1]*1000 + math.floor(now[2]/1000)
local untilMs = tonumber(redis.call('HGET', KEYS[4], 'until') or '0')
local retry = 0
if untilMs > ms then
 redis.call('HINCRBY', KEYS[7], 'circuit_rejected', 1); redis.call('EXPIRE', KEYS[7], 172800)
 return {-1, math.ceil((untilMs-ms)/1000)}
end
for i=1,3 do
 local count = tonumber(redis.call('GET', KEYS[i]) or '0'); local ttl = redis.call('PTTL', KEYS[i])
 if not count or count < 0 or (count > 0 and ttl < 0) then return {-2, 5} end
 if count >= tonumber(ARGV[(i-1)*2+1]) then retry = math.max(retry, ttl, 1) end
end
if retry > 0 then
 redis.call('HINCRBY', KEYS[7], 'quota_rejected', 1); redis.call('EXPIRE', KEYS[7], 172800)
 return {0, math.ceil(retry/1000)}
end
local probe = 0
if untilMs > 0 then
 if not redis.call('SET', KEYS[5], ARGV[7], 'NX', 'PX', 15000) then return {-1, 5} end
 probe = 1
end
for i=1,3 do
 local count = redis.call('INCR', KEYS[i]); if count == 1 then redis.call('PEXPIRE', KEYS[i], ARGV[(i-1)*2+2]) end
end
local generation = tonumber(redis.call('HGET', KEYS[4], 'generation') or '0')
redis.call('SET', KEYS[6], cjson.encode({generation=generation, probe=probe, started=ms}), 'PX', 30000)
redis.call('HINCRBY', KEYS[7], 'admitted', 1); redis.call('EXPIRE', KEYS[7], 172800)
return {1, 0}
`;
const REPORT = `
local raw = redis.call('GET', KEYS[3]); if not raw then return 0 end
redis.call('DEL', KEYS[3]); local permit = cjson.decode(raw)
local now = redis.call('TIME'); local ms = now[1]*1000 + math.floor(now[2]/1000)
local elapsed = math.max(0, ms-permit.started)
redis.call('HINCRBY', KEYS[4], ARGV[2], 1)
redis.call('HINCRBY', KEYS[4], 'duration_ms', elapsed)
local bucket = 'latency_gt_2000'
if elapsed <= 100 then bucket = 'latency_le_100' elseif elapsed <= 500 then bucket = 'latency_le_500' elseif elapsed <= 2000 then bucket = 'latency_le_2000' end
redis.call('HINCRBY', KEYS[4], bucket, 1); redis.call('EXPIRE', KEYS[4], 172800)
local generation = tonumber(redis.call('HGET', KEYS[1], 'generation') or '0')
if permit.generation ~= generation then return 1 end
if permit.probe == 1 and redis.call('GET', KEYS[2]) ~= ARGV[1] then return 1 end
if ARGV[2] == 'success' then
 redis.call('HSET', KEYS[1], 'failures', 0)
 if permit.probe == 1 then
  redis.call('HSET', KEYS[1], 'until', 0, 'generation', generation+1); redis.call('DEL', KEYS[2])
 end
else
 local failures = redis.call('HINCRBY', KEYS[1], 'failures', 1)
 if failures >= 5 or permit.probe == 1 then
  redis.call('HSET', KEYS[1], 'until', ms+30000, 'generation', generation+1, 'failures', 0); redis.call('DEL', KEYS[2])
  redis.call('HINCRBY', KEYS[4], 'circuit_opened', 1)
 end
end
redis.call('EXPIRE', KEYS[1], 300)
return 1
`;
export function protectionKeys(supplier: string, policy: Policy) {
  const prefix = `supplier:{${supplier}-${policy.account}}`;
  return { state: `${prefix}:circuit`, probe: `${prefix}:probe`, permit: (token: string) => `${prefix}:permit:${token}`, metrics: `${prefix}:metrics:${new Date().toISOString().slice(0, 10)}` };
}
export async function acquireSupplierPermit(redis: Redis, supplier: string, policy: Policy, ip: string, key: string) {
  const token = randomUUID(); const keys = protectionKeys(supplier, policy);
  const result = await redis.eval(ACQUIRE, 7, ...quotaKeys(supplier, policy, ip, key), keys.state, keys.probe, keys.permit(token), keys.metrics, 1, policy.intervalMs, policy.daily, 86400000, policy.perMinute, 60000, token) as unknown;
  if (!Array.isArray(result) || result.length !== 2 || !result.every(Number.isFinite)) throw new Error("保护检查不可用");
  const [decision, retryAfter] = result as number[];
  return { status: decision === 1 ? 204 : decision === 0 ? 429 : 503, retryAfter, token: decision === 1 ? token : undefined };
}
export async function reportSupplierOutcome(redis: Redis, supplier: string, policy: Policy, token: string, outcome: string) {
  if (!/^[a-f0-9-]{36}$/.test(token) || !["success", "failure"].includes(outcome)) throw new Error("结果格式无效");
  const keys = protectionKeys(supplier, policy);
  return redis.eval(REPORT, 4, keys.state, keys.probe, keys.permit(token), keys.metrics, token, outcome);
}
