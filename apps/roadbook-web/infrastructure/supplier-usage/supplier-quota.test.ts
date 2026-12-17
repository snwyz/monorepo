import { afterEach, expect, it, vi } from "vitest";
import { visitorIpv4, withSupplierQuota } from "./supplier-quota";

const request = (ip: string) => new Request("https://qqmap.app/api", {
  headers: { "x-vercel-forwarded-for": ip, "x-forwarded-for": "1.2.3.4" },
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it("每个热实例内各来源、各入口分开计数，到期恢复且不联系后端", async () => {
  vi.stubEnv("VERCEL", "1");
  vi.useFakeTimers();
  const wrapped = () => withSupplierQuota(async (req: Request) => new Response(req.url), 1);
  const get = wrapped();
  expect((await get(request("192.0.2.1"))).status).toBe(200);
  const denied = await get(request("192.0.2.1"));
  expect(denied.status).toBe(429);
  expect(denied.headers.get("retry-after")).toBe("60");
  expect((await get(request("192.0.2.2"))).status).toBe(200);
  expect((await wrapped()(request("192.0.2.1"))).status).toBe(200);
  vi.advanceTimersByTime(60000);
  expect((await get(request("192.0.2.1"))).status).toBe(200);
});
it("只信任平台来源，缺少 IPv4、私网和多值地址不能用来定位", () => {
  vi.stubEnv("VERCEL", "1");
  expect(visitorIpv4(request("::ffff:192.0.2.1"))).toBe("192.0.2.1");
  for (const ip of ["", "127.0.0.1", "192.168.1.1", "10.1.2.3", "100.64.1.2", "8.8.8.8,1.2.3.4", "::1"]) {
    expect(visitorIpv4(request(ip))).toBeUndefined();
  }
});
