import { randomUUID } from "node:crypto";
import type Redis from "ioredis";
import { getSupplierRedis } from "../../supplier-usage/redis-runtime";
import { hash } from "../domain/route";

const TTL = 30 * 60_000;
// 只接受已核算的容量，未配置的环境保留原上限。
const budget = process.env.ROUTE_CACHE_MIB;
const BYTES = (budget === "192" ? 192 : budget === "32" ? 32 : 64) * 1024 * 1024;
const COUNT = 1024;
type Connect = () => Promise<Pick<Redis,"eval">>;
type Scope = { planId: string; revisionId: string; provider: string; index: number };
export type CacheReply = { status: "hit"; data: unknown; ttlMs: number } | { status: "miss"; lease: string }
  | { status: "busy" | "bypass" | "done" };

// 同一环境共用 hash tag。过期时间、访问顺序分别维护，命中只更新 LRU，不续租。
// 载荷和锁均使用带 TTL 的独立键；索引仅引用本命名空间的键，清理不扫描整个 Redis。
const CACHE = `
local lru,expiry,sizes,leases,seq,total=unpack(KEYS)
local op,key,token,payload=unpack(ARGV)
local ttl,budget,limit=tonumber(ARGV[5]),tonumber(ARGV[6]),tonumber(ARGV[7])
local t=redis.call('TIME')
local now=t[1]*1000+math.floor(t[2]/1000)
local function touch(k)
  redis.call('ZADD',lru,redis.call('INCR',seq),k)
  redis.call('PEXPIRE',seq,ttl)
  redis.call('PEXPIRE',lru,ttl)
end
local function remove(k)
  local n=tonumber(redis.call('HGET',sizes,k) or '0')
  if n>0 then redis.call('DECRBY',total,n) end
  redis.call('DEL',k)
  redis.call('ZREM',lru,k)
  redis.call('ZREM',expiry,k)
  redis.call('HDEL',sizes,k)
end
for _,k in ipairs(redis.call('ZRANGEBYSCORE',expiry,'-inf',now)) do remove(k) end
redis.call('ZREMRANGEBYSCORE',leases,'-inf',now)
if op=='purge' then
  for _,k in ipairs(redis.call('ZRANGE',lru,0,-1)) do
    if string.sub(k,1,#key)==key then remove(k) end
  end
  for _,k in ipairs(redis.call('ZRANGE',leases,0,-1)) do
    if string.sub(k,1,#key)==key then redis.call('DEL',k); redis.call('ZREM',leases,k) end
  end
  return {'done'}
end
local lock=key..':lock'
if op=='lookup' then
  local value=redis.call('GET',key)
  local remaining=redis.call('PTTL',key)
  if value and remaining>0 then touch(key); return {'hit',value,remaining} end
  if redis.call('SET',lock,token,'PX',12000,'NX') then
    redis.call('ZADD',leases,now+12000,lock)
    redis.call('PEXPIRE',leases,12000)
    return {'miss'}
  end
  return {'busy'}
end
if redis.call('GET',lock) ~= token then return {'done'} end
redis.call('DEL',lock)
redis.call('ZREM',leases,lock)
if payload=='' then return {'done'} end
if redis.call('HEXISTS',sizes,key)==1 then remove(key) end
while redis.call('ZCARD',lru)>=limit or tonumber(redis.call('GET',total) or '0')+#payload>budget do
  local oldest=redis.call('ZRANGE',lru,0,0)[1]
  if not oldest then return {'bypass'} end
  remove(oldest)
end
redis.call('SET',key,payload,'PX',ttl)
redis.call('ZADD',expiry,now+ttl,key)
redis.call('HSET',sizes,key,#payload)
redis.call('INCRBY',total,#payload)
touch(key)
for _,k in ipairs({expiry,sizes,total}) do redis.call('PEXPIRE',k,ttl) end
return {'done'}
`;

function keys(namespace: string) {
  const prefix = "routes:{shared-legs-" + namespace + "}:v2:";
  const indices = ["lru","expiry","sizes","leases","sequence","bytes"].map(k => prefix+k);
  return { indices, prefix };
}
export async function sharedLegCache(namespace: string, scope: Scope, lease?: string, data?: unknown,
  connect: Connect = getSupplierRedis): Promise<CacheReply> {
  const { prefix, indices } = keys(namespace);
  const key = prefix + hash(scope.planId) + ":" + hash(scope.revisionId) + ":" + hash(scope.provider + ":" + scope.index);
  try {
    const redis = await connect();
    const ticket = lease ?? randomUUID();
    const payload = data && lease ? JSON.stringify(data) : "";
    const [state, value, remaining] = await redis.eval(CACHE, indices.length, ...indices,
      lease ? "fill" : "lookup", key, ticket, Buffer.byteLength(payload) <= 524288 ? payload : "",
      TTL, BYTES, COUNT) as [string,string?,number?];
    if (state === "hit" && value && remaining && remaining > 0)
      return { status:"hit", data: JSON.parse(value), ttlMs: Math.min(remaining, TTL) };
    if (state === "miss") return { status:"miss", lease:ticket };
    if (state === "busy" || state === "done") return { status:state };
    return { status:"bypass" };
  } catch { return { status:"bypass" }; }
}

export async function purgeSharedLegs(namespace: string, planId: string, revisionId?: string, connect: Connect = getSupplierRedis) {
  const { prefix, indices } = keys(namespace);
  const match = prefix + hash(planId) + ":" + (revisionId ? hash(revisionId) + ":" : "");
  await (await connect()).eval(CACHE, indices.length, ...indices, "purge", match, "", "", TTL, BYTES, COUNT);
}
