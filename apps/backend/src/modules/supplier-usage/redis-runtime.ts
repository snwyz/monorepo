import Redis from "ioredis";
let redis: Redis | undefined;
let connecting: Promise<Redis> | undefined;
export async function getSupplierRedis(): Promise<Redis> {
  if (!process.env.SUPPLIER_REDIS_URL) throw new Error("缺少共享存储");
  if (!redis) {
    redis = new Redis(process.env.SUPPLIER_REDIS_URL, { connectTimeout: 2000, commandTimeout: 2000, maxRetriesPerRequest: 0, enableOfflineQueue: false, lazyConnect: true });
    redis.on("error", () => {});
    const client = redis;
    connecting = client.connect().then(() => client).catch(error => { client.disconnect(); redis = undefined; connecting = undefined; throw error; });
  }
  return connecting!;
}
export function closeSupplierRedis() { redis?.disconnect(); redis = undefined; connecting = undefined; }
