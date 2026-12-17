import { createHmac, randomBytes } from "node:crypto";
import { isIPv4 } from "node:net";

function clientIp(request: Request) {
  if (process.env.VERCEL === "1") return request.headers.get("x-vercel-forwarded-for")?.trim();
  return request.headers.get("x-forwarded-for")?.split(",")[0].trim();
}

// 不把服务端出口地址、私网地址或客户端自填的查询参数用作访客位置。
export function visitorIpv4(request: Request) {
  const ip = clientIp(request)?.replace(/^::ffff:/i, "");
  if (!ip || !isIPv4(ip)) return undefined;
  const [a, b] = ip.split(".").map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return undefined;
  return ip;
}

const salt = randomBytes(32);
// 每个路由的每个热实例独立计数，最多保留 4096 个临时摘要，不持久化访客地址。
export function withSupplierQuota<A extends [Request, ...unknown[]]>(
  handler: (...args: A) => Promise<Response>, perMinute = 60,
) {
  const visitors = new Map<string, { remaining: number; expires: number }>();
  return async (...args: A): Promise<Response> => {
    const now = Date.now();
    const subject = createHmac("sha256", salt).update(clientIp(args[0]) || "unknown").digest("hex");
    let bucket = visitors.get(subject);
    if (!bucket || bucket.expires <= now) {
      visitors.delete(subject);
      if (visitors.size >= 4096) visitors.delete(visitors.keys().next().value!);
      bucket = { remaining: perMinute, expires: now + 60_000 };
      visitors.set(subject, bucket);
    }
    if (bucket.remaining <= 0) {
      return Response.json({ message: "请求频繁，请稍后重试" }, {
        status: 429,
        headers: { "Cache-Control": "no-store", "Retry-After": String(Math.ceil((bucket.expires - now) / 1000)) },
      });
    }
    bucket.remaining--;
    return handler(...args);
  };
}
