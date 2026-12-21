import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { AmapWebAdapter, TencentMapWebAdapter, type WebMapAdapter } from "@roadbook/map/web";
import { GET as amapRoute } from "@/app/api/amap/route/route";
import { GET as tencentRoute } from "@/app/api/tencent-map/route/route";
import { requestAmapWebService } from "@/lib/amap/amap-web-service";
import { requestTencentMapWebService } from "@/lib/tencent-map/tencent-map-web-service";

vi.mock("@/lib/amap/amap-web-service", () => ({ requestAmapWebService: vi.fn() }));
vi.mock("@/lib/tencent-map/tencent-map-web-service", () => ({ requestTencentMapWebService: vi.fn() }));
beforeEach(() => vi.clearAllMocks());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const request = (mode: string, from = "30,104") => new NextRequest(`http://localhost/api/route?from=${from}&to=30.01,104.01&mode=${mode}&strategy=19&policy=LEAST_TIME,REAL_TRAFFIC`);

describe("交通方式服务代理", () => {
  it.each([
    ["amap", "one-way", "avoid-highway", "13"],
    ["amap", "round-trip", "avoid-highway", "13"],
    ["tencent", "one-way", "avoid-highway", "LEAST_TIME,AVOID_HIGHWAY"],
    ["tencent", "round-trip", "avoid-highway", "LEAST_TIME,AVOID_HIGHWAY"],
    ["tencent", "one-way", "highway", "LEAST_TIME,HIGHWAY_FIRST"],
    ["tencent", "round-trip", "highway", "LEAST_TIME,HIGHWAY_FIRST"],
    ["tencent", "one-way", "recommend", "LEAST_TIME,REAL_TRAFFIC"],
  ] as const)("%s 地图适配器的 %s 驾车请求通过真实路由处理器传递 %s", async (provider, scope, strategy, expected) => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { setTimeout, clearTimeout });
    vi.mocked(requestAmapWebService).mockResolvedValue({ ok: true, data: { status: "1", route: { paths: [{ distance: "1000", duration: "120", steps: [{ polyline: "104,30;104.01,30.01" }] }] } } });
    vi.mocked(requestTencentMapWebService).mockResolvedValue({ ok: true, data: { status: 0, result: { routes: [{ distance: 1000, duration: 2, polyline: [30, 104, 10000, 10000] }] } } });
    const fetch = vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      // 只挂载实际存在的 App Router 入口，旧地址像真实服务一样返回 HTML 404。
      if (url.pathname === "/api/amap/route") return amapRoute(new NextRequest(url));
      if (url.pathname === "/api/tencent-map/route") return tencentRoute(new NextRequest(url));
      return new Response("<!DOCTYPE html><title>404</title>", { status: 404 });
    });
    vi.stubGlobal("fetch", fetch);
    const adapter = Reflect.construct(provider === "amap" ? AmapWebAdapter : TencentMapWebAdapter, [{}, Promise.resolve(null)]) as WebMapAdapter;
    const points = [{ id: "a", latitude: 30, longitude: 104 }, { id: "b", latitude: 30.01, longitude: 104.01 }];
    const pending = adapter.calculateDrivingRoute(points, strategy, scope);
    const settled = pending.then(result => ({ result }), error => ({ error }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(await settled).toMatchObject({ result: { scope, distanceMeters: scope === "one-way" ? 1000 : 2000 } });
    expect(fetch).toHaveBeenCalledTimes(scope === "one-way" ? 1 : 2);
    for (const [input] of fetch.mock.calls) {
      const url = new URL(input, "http://localhost");
      expect(url.pathname).toBe(provider === "amap" ? "/api/amap/route" : "/api/tencent-map/route");
      expect(url.searchParams.get("mode")).toBe("driving");
      expect(url.searchParams.get(provider === "amap" ? "strategy" : "policy")).toBe(expected);
    }
    if (provider === "tencent") {
      expect(requestTencentMapWebService).toHaveBeenCalledTimes(fetch.mock.calls.length);
      for (const [path, params] of vi.mocked(requestTencentMapWebService).mock.calls) {
        expect(path).toBe("/ws/direction/v1/driving/");
        expect(params.policy).toBe(expected);
      }
    }
  });
  it("统一驾车入口保留路线生成脚本的策略与供应商响应", async () => {
    const amapData = { status: "1", route: { paths: [{ distance: "2000" }] } };
    const tencentData = { status: 0, result: { routes: [{ distance: 2000 }] } };
    vi.mocked(requestAmapWebService).mockResolvedValue({ ok: true, data: amapData });
    vi.mocked(requestTencentMapWebService).mockResolvedValue({ ok: true, data: tencentData });
    const driving = new NextRequest("http://localhost/api/route?from=30,104&to=30.01,104.01&mode=driving&strategy=13&policy=LEAST_TIME,AVOID_HIGHWAY");
    expect(await (await amapRoute(driving)).json()).toEqual(amapData);
    expect(requestAmapWebService).toHaveBeenCalledWith("/v3/direction/driving", { origin: "104,30", destination: "104.01,30.01", strategy: "13", extensions: "all", nosteps: "0" });
    expect(await (await tencentRoute(driving)).json()).toEqual(tencentData);
    expect(requestTencentMapWebService).toHaveBeenCalledWith("/ws/direction/v1/driving/", { from: "30,104", to: "30.01,104.01", policy: "LEAST_TIME,AVOID_HIGHWAY" });
  });
  it("拒绝非法坐标和模式，不向供应商发出请求", async () => {
    for (const get of [amapRoute, tencentRoute]) {
      expect((await get(request("bus"))).status).toBe(400);
      expect((await get(request("walking", "91,104"))).status).toBe(400);
    }
    expect(requestAmapWebService).not.toHaveBeenCalled();
    expect(requestTencentMapWebService).not.toHaveBeenCalled();
  });
  it("高德骑行 v4 字段归一化，正确转换经纬度且不传驾车策略", async () => {
    vi.mocked(requestAmapWebService).mockResolvedValue({ ok: true, data: { errcode: 0, data: { paths: [{ duration: 600, distance: 2000 }] } } });
    const result = await amapRoute(request("cycling"));
    expect(await result.json()).toEqual({ status: "1", info: "OK", route: { paths: [{ duration: 600, distance: 2000 }] } });
    expect(requestAmapWebService).toHaveBeenCalledWith("/v4/direction/bicycling", { origin: "104,30", destination: "104.01,30.01" });
  });
  it("供应商骑行错误按失败返回，不制造有效路线", async () => {
    vi.mocked(requestAmapWebService).mockResolvedValue({ ok: true, data: { errcode: 30005, errmsg: "距离超限" } });
    const result = await amapRoute(request("cycling"));
    expect(result.status).toBe(502);
    expect(await result.json()).toEqual({ status: "0", info: "距离超限" });
  });
  it("腾讯步骑使用专用路径，坐标维持纬度在前，剥离驾车策略", async () => {
    vi.mocked(requestTencentMapWebService).mockResolvedValue({ ok: true, data: { status: 0, result: { routes: [] } } });
    for (const mode of ["walking", "cycling"]) await tencentRoute(request(mode));
    expect(requestTencentMapWebService).toHaveBeenNthCalledWith(1, "/ws/direction/v1/walking/", { from: "30,104", to: "30.01,104.01" });
    expect(requestTencentMapWebService).toHaveBeenNthCalledWith(2, "/ws/direction/v1/bicycling/", { from: "30,104", to: "30.01,104.01" });
  });
});
