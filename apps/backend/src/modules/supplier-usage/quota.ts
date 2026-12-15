import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
export const suppliers = ["amap", "tencent", "tesla", "elevation"] as const;
export type Supplier = typeof suppliers[number];
export interface Policy { account: string; intervalMs: number; daily: number; perMinute: number }
export function readPolicy(supplier: string, env = process.env): Policy {
  if (!suppliers.includes(supplier as Supplier)) throw new Error("不支持的供应商");
  const policy = JSON.parse(env.SUPPLIER_QUOTA_POLICIES ?? "{}")[supplier] as Policy;
  if (!policy || !/^[a-z0-9-]{1,48}$/.test(policy.account) ||
    ![policy.intervalMs, policy.daily, policy.perMinute].every(v => Number.isSafeInteger(v) && v > 0) ||
    policy.intervalMs > 86400000 || policy.daily > 10000000 || policy.perMinute > 10000) throw new Error("额度未配置");
  return policy;
}
export function authorize(key: string | undefined, expected: string | undefined) {
  return !!key && /^[a-f0-9]{64}$/i.test(key) && !!expected && /^[a-f0-9]{64}$/i.test(expected) && key.length === expected.length && timingSafeEqual(Buffer.from(key), Buffer.from(expected));
}
export function quotaKeys(supplier: string, policy: Policy, ip: string, key: string) {
  if (!isIP(ip)) throw new Error("来源无效");
  const subject = createHmac("sha256", key).update(ip).digest("hex");
  const prefix = `supplier:{${supplier}-${policy.account}}`;
  return [`${prefix}:interval`, `${prefix}:day`, `${prefix}:subject:${subject}`];
}
// 先检查全部窗口再消耗；全局最小间隔避免固定秒窗口边界突发。
export const quotaLua = `
local retry = 0
for i, key in ipairs(KEYS) do
  local count = tonumber(redis.call('GET', key) or '0')
  local ttl = redis.call('PTTL', key)
  if not count or count < 0 or (count > 0 and ttl < 0) then return -1 end
  if count >= tonumber(ARGV[(i-1)*2+1]) then retry = math.max(retry, ttl, 1) end
end
if retry > 0 then return retry end
for i, key in ipairs(KEYS) do
  local count = redis.call('INCR', key)
  if count == 1 then redis.call('PEXPIRE', key, ARGV[(i-1)*2+2]) end
end
return 0
`;
export async function consumeQuota(redis: { eval(script: string, count: number, ...args: (string | number)[]): Promise<unknown> }, supplier: string, policy: Policy, ip: string, key: string) {
  const result = await redis.eval(quotaLua, 3, ...quotaKeys(supplier, policy, ip, key), 1, policy.intervalMs, policy.daily, 86400000, policy.perMinute, 60000);
  if (typeof result !== "number" || !Number.isFinite(result) || result < 0) throw new Error("额度检查不可用");
  return Math.ceil(result / 1000);
}
