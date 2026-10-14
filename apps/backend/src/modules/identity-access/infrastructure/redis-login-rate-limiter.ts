import type Redis from "ioredis";
import { AuthError } from "../domain/model";
import type { LoginRateLimiter } from "../domain/ports";

// 同一 Lua 中先检查全部窗口，再消耗全部额度；Redis Cluster 的键共享 hash tag。
export const CONSUME_LIMITS_LUA = `
local retry = 0
for i, key in ipairs(KEYS) do
  local count = tonumber(redis.call('GET', key) or '0')
  if count >= tonumber(ARGV[(i-1)*2+1]) then
    retry = math.max(retry, redis.call('PTTL', key), 1000)
  end
end
if retry > 0 then return retry end
for i, key in ipairs(KEYS) do
  local count = redis.call('INCR', key)
  if count == 1 then redis.call('PEXPIRE', key, ARGV[(i-1)*2+2]) end
end
return 0
`;
export function createRedisLoginRateLimiter(redis: Redis, namespace: string): LoginRateLimiter {
  return {
    async consume(rules) {
      if (!rules.length) return;
      let retry: number;
      try {
        retry = Number(await redis.eval(CONSUME_LIMITS_LUA, rules.length, ...rules.map(rule => `identity:{${namespace}}:${rule.key}`), ...rules.flatMap(rule => [rule.limit, rule.windowMs])));
      } catch { throw new AuthError("unavailable", 30); }
      if (!Number.isFinite(retry)) throw new AuthError("unavailable", 30);
      if (retry > 0) throw new AuthError("rate-limited", Math.ceil(retry / 1000));
    },
  };
}
