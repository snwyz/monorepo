import { describe, it, expect, vi } from "vitest";
import { consumeSupplierQuota, withSupplierQuota } from "./supplier-quota";
const env: NodeJS.ProcessEnv = { NODE_ENV: "production", VERCEL: "1", SUPPLIER_BACKEND_URL: "https://backend.example", SUPPLIER_GATEWAY_KEY: "a".repeat(64) };
const request = () => new Request("https://app.example/api", { headers: { "x-vercel-forwarded-for": "1.2.3.4", "x-forwarded-for": "8.8.8.8" } });
describe("Web 供应商额度边界", () => {
  it("每次外呼独立授权，覆盖伪造来源", async () => {
    const transport = vi.fn().mockResolvedValue(new Response(null, { status: 204, headers: { "x-roadbook-quota-permit": "a".repeat(36) } }));
    const handler = withSupplierQuota(async (_request: Request) => { void _request; await consumeSupplierQuota("amap", transport, env); await consumeSupplierQuota("amap", transport, env); return new Response("ok"); });
    expect((await handler(request())).status).toBe(200); expect(transport).toHaveBeenCalledTimes(2);
    expect(transport.mock.calls[0][1].headers["x-roadbook-client-ip"]).toBe("1.2.3.4");
  });
  it.each([429, 500])("内部捕获不能吞掉额度拒绝 %s", async status => {
    const transport = vi.fn().mockResolvedValue(new Response(null, { status, headers: { "Retry-After": "12" } }));
    const handler = withSupplierQuota(async (_request: Request) => { void _request; try { await consumeSupplierQuota("tesla", transport, env); } catch {} return new Response("缓存或错误"); });
    const response = await handler(request()); expect(response.status).toBe(status === 429 ? 429 : 503); expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("无可信来源、断连、无请求上下文均不放行", async () => {
    const transport = vi.fn().mockRejectedValue(new Error("断连"));
    const handler = withSupplierQuota(async (_request: Request) => { void _request; await consumeSupplierQuota("amap", transport, env); return new Response("不应到达"); });
    expect((await handler(new Request("https://app.example"))).status).toBe(503); expect(transport).not.toHaveBeenCalled();
    expect((await handler(request())).status).toBe(503);
    await expect(consumeSupplierQuota("amap", transport, env)).rejects.toThrow();
  });
  it("并行请求的拒绝状态互相隔离", async () => {
    const handler = withSupplierQuota(async (request: Request) => { await consumeSupplierQuota("amap", vi.fn().mockResolvedValue(new Response(null, { status: request.headers.has("reject") ? 429 : 204, headers: { "x-roadbook-quota-permit": "a".repeat(36) } })), env); return new Response("ok"); });
    const denied = request(); denied.headers.set("reject", "1");
    expect((await Promise.all([handler(denied), handler(request())])).map(r => r.status)).toEqual([429, 200]);
  });
});
