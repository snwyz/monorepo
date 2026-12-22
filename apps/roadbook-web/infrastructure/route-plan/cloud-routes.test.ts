import { afterEach, expect, it, vi } from "vitest";
import { createAuthBackendProxy, createRouteBackendProxy } from "../identity-access/auth-backend-proxy";
import { cloudClient } from "./cloud-routes";
const env = { NODE_ENV: "test" as const };
const url = "http://localhost:3000/api/";
afterEach(() => vi.unstubAllGlobals());
it("完整路线可超过登录限制，登录仍限制 12 KiB，路线限制四百万字节", async () => {
  const transport = vi.fn().mockImplementation(async () => new Response("{}"));
  const proxy = createRouteBackendProxy(env,transport);
  const post = (length: number) => new Request(url + "route-plans", { method: "POST", body: "x".repeat(length) });
  expect((await createAuthBackendProxy(env,transport)(post(12289),"google")).status).toBe(413);
  expect((await proxy(post(4000000))).status).toBe(200);
  expect((await proxy(post(4000001))).status).toBe(413);
  expect(transport).toHaveBeenCalledTimes(1);
});
it("匿名预览不向后端 URL 暴露令牌，拒绝代理其他服务", async () => {
  const transport = vi.fn().mockResolvedValue(new Response("{}", { headers: { "set-cookie": "x=y" } }));
  const proxy = createRouteBackendProxy(env,transport);
  const response = await proxy(new Request(url + "shared-routes?r=secret", { headers: { "x-route-share": "private" } }));
  const [endpoint, options] = transport.mock.calls[0];
  expect(endpoint.href).toBe("http://127.0.0.1:3001/api/shared-routes");
  expect(options.headers.get("x-route-share")).toBe("private");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.has("set-cookie")).toBe(false);
  expect((await proxy(new Request(url + "auth/session"))).status).toBe(404);
});
it("丢失回执后同一次 Fork 使用原幂等键，成功后可以主动再次创建", async () => {
  const keys: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path, options) => {
    if (path === "/api/auth/context") return Response.json({csrf:"ok"});
    keys.push(options.headers.get("idempotency-key"));
    if (keys.length === 1) throw new Error("断网");
    return Response.json({ id:"p", version:1 });
  }));
  const client = cloudClient("actor", "aB_0-zXY1234567890cdeQ");
  await expect(client.fork()).rejects.toThrow();
  await client.fork(); await client.fork();
  expect(keys[0]).toBe(keys[1]);
  expect(keys[2]).not.toBe(keys[0]);
});

it("服务端限流与本地拦截向分享页提供同一重试时间", async () => {
  const transport = vi.fn().mockResolvedValue(new Response("", { status:429, headers:{"Retry-After":"10"} }));
  vi.stubGlobal("fetch", transport);
  const api = cloudClient(undefined, "aB_0-zXY1234567890cdeQ");
  const failure = await api.preview().catch(error => error);
  expect(failure.retryAt).toBeGreaterThan(Date.now());
  await expect(api.preview()).rejects.toMatchObject({ status:429, retryAt:failure.retryAt });
  expect(transport).toHaveBeenCalledTimes(1);
});
