import { Readable } from "node:stream";
import type { Request, Response } from "express";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RouteController } from "./route-controller";

const consume = vi.hoisted(() => vi.fn());
const gateway = "b".repeat(64);
const token = "aB_0-zXY1234567890cdeQ";
vi.mock("../../identity-access/infrastructure/create-authentication-runtime", () => ({
  getAuthenticationRuntime: async () => ({
    config: { namespace: "test", origin: "https://example.org" },
    limiter: { consume }, crypto: { digest: () => "test" }, service: {},
  }),
}));
vi.mock("pg", () => ({ Pool: class {
  on() {}
  async query(sql: string) {
    if (sql.includes("FROM planning.planning_route_share")) return { rows: [{
      sharer_id:"11111111-1111-4111-8111-111111111111",
      snapshot: {name:"环线", strategy:"highway", provider:"amap", scope:"one-way"}, version:1, allow_fork:true,
    }] };
    if (sql.includes("FROM planning.planning_control_point")) return { rows: [
      {id:"a", name:"甲", address:"", latitude:30, longitude:103, mode:"driving"},
      {id:"b", name:"乙", address:"", latitude:31, longitude:104, mode:"driving"},
    ] };
    throw new Error("未预期的数据库调用");
  }
}}));

async function handle(path: string, body?: object, key = gateway) {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body ?? {}))]), {
    method: body ? "POST" : "GET", originalUrl: "/api/" + path,
    is: () => true, headers: { "x-roadbook-gateway-key":key, "x-roadbook-client-ip":"127.0.0.1", "x-route-share":token },
  });
  const res = { set: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
  await new RouteController().handle(req as unknown as Request, res as unknown as Response);
  return res;
}
beforeEach(() => { vi.stubEnv("AUTH_GATEWAY_KEY", gateway); consume.mockReset(); });
afterEach(() => vi.unstubAllEnvs());

it("游客分享详情和匹配路段经过网关与限流，私人接口仍需登录", async () => {
  const preview = await handle("shared-routes");
  expect(preview.json).toHaveBeenCalledWith(expect.objectContaining({ version:1, allowFork:true, sharerAlias:expect.stringMatching(/^旅行者 /) }));
  expect(preview.set).toHaveBeenCalledWith(expect.objectContaining({ "Cache-Control":"private, no-store" }));
  const leg = await handle("internal/route-leg-cache", {
    token, verifyOnly:true, provider:"amap", mode:"driving", policy:"19", from:"30,103", to:"31,104",
  });
  expect(leg.json).toHaveBeenCalledWith({status:"verified"});
  expect(consume).toHaveBeenCalledTimes(2);
  expect((await handle("route-plans")).status).toHaveBeenCalledWith(401);
  expect((await handle("shared-routes/fork", {})).status).toHaveBeenCalledWith(403);
});
it("无受信网关不提供详情和内部路段", async () => {
  expect((await handle("shared-routes", undefined, "")).status).toHaveBeenCalledWith(403);
  expect((await handle("internal/route-leg-cache", {}, "")).status).toHaveBeenCalledWith(403);
  expect(consume).not.toHaveBeenCalled();
});
