import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { AmapWebAdapter, TencentMapWebAdapter, type WebMapAdapter } from "@roadbook/map/web";
import { GET as amap } from "@/app/api/amap/route/route";
import { GET as tencent } from "@/app/api/tencent-map/route/route";
import { requestAmapWebService } from "@/lib/amap/amap-web-service";
import { requestTencentMapWebService } from "@/lib/tencent-map/tencent-map-web-service";
import { createRouteBackendProxy } from "@/infrastructure/identity-access/auth-backend-proxy";

vi.mock("@/lib/amap/amap-web-service", () => ({requestAmapWebService:vi.fn()}));
vi.mock("@/lib/tencent-map/tencent-map-web-service", () => ({requestTencentMapWebService:vi.fn()}));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const points = [{id:"a", latitude:30,longitude:104},{id:"b",latitude:30.01,longitude:104.01}];
const token = "aB_0-zXY1234567890cdeQ";
const headers = { "x-route-share": token };
it.each([
  ["amap", "avoid-highway", "13"],
  ["tencent", "avoid-highway", "LEAST_TIME,AVOID_HIGHWAY"],
  ["tencent", "highway", "LEAST_TIME,HIGHWAY_FIRST"],
] as const)("%s %s 分享逐次鉴权、服务端复用、过期重算，令牌不进入 URL", async (provider, strategy, policy) => {
  vi.useFakeTimers();
  vi.stubGlobal("window", {setTimeout,clearTimeout});
  vi.mocked(requestAmapWebService).mockResolvedValue({ok:true,data:{status:"1",sensitive:"discard",route:{paths:[
    { distance:"1000", duration:"120",steps:[{polyline:"104,30;104.01,30.01"}] }]}}});
  vi.mocked(requestTencentMapWebService).mockResolvedValue({ok:true,data:{status:0,sensitive:"discard",result:{routes:[
    {distance:1000,duration:2,polyline:[30,104,10000,10000]}]}}});
  const service = provider === "amap" ? requestAmapWebService : requestTencentMapWebService;
  let entry: unknown;
  let expires = 0, reads = 0;
  const transport = vi.fn(async (input: string | URL, init?: RequestInit):Promise<Response> => {
    const url = new URL(input,"http://localhost");
    expect(url.href).not.toContain(token);
    if (url.pathname === "/api/internal/route-leg-cache") {
      const body = JSON.parse(Buffer.from(init!.body as Uint8Array).toString());
      expect(body).toMatchObject({token,provider,policy,mode:"driving",from:"30,104",to:"30.01,104.01"});
      if (body.lease) {
        expect(body.data).not.toHaveProperty("sensitive");
        entry = body.data; expires = Date.now() + 1800000;
        return Response.json({status:"done"});
      }
      reads++;
      return Response.json(expires > Date.now() ? {status:"hit",data:entry,ttlMs:expires-Date.now()} : {status:"miss",lease:"ticket"});
    }
    return (provider === "amap" ? amap : tencent)(new NextRequest(url,{headers:init?.headers}));
  });
  vi.stubGlobal("fetch",transport);
  const adapter = () => Reflect.construct(provider === "amap" ? AmapWebAdapter : TencentMapWebAdapter, [{},Promise.resolve(null)]) as WebMapAdapter;
  const run = async (client:WebMapAdapter) => {
    const job = client.calculateRoute(points, strategy,"one-way",{},undefined,token);
    const result = job.then(value => value, e => e);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toMatchObject({distanceMeters:1000});
  };
  const first = adapter();
  await run(first); await run(first);
  expect(reads).toBe(2);
  await vi.advanceTimersByTimeAsync(1200000);
  const second = adapter();
  await run(second);
  expect(reads).toBe(3);
  expect(service).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(600001);
  await run(second);
  expect(service).toHaveBeenCalledTimes(2);
  if (provider === "tencent") {
    expect(requestTencentMapWebService).toHaveBeenCalledWith("/ws/direction/v1/driving/", {
      from:"30,104", to:"30.01,104.01", policy,
    });
  }
});
it("撤销链接拒绝算路，浏览器无法通过通用代理写入内部缓存", async () => {
  const transport = vi.fn().mockResolvedValue(Response.json({}, {status:404}));
  vi.stubGlobal("fetch",transport);
  const req = new NextRequest("http://localhost/api/amap/route?from=30,104&to=30.01,104.01&mode=driving",{headers});
  expect((await amap(req)).status).toBe(404);
  expect(requestAmapWebService).not.toHaveBeenCalled();
  const forged = new Request("http://localhost/api/internal/route-leg-cache",{method:"POST",body:"{}"});
  expect((await createRouteBackendProxy()(forged)).status).toBe(404);
  expect(transport).toHaveBeenCalledTimes(1);
});

it.each([401, 404])("旁路算路后再次验证，失权 %i 不返回道路，只转交会话", async status => {
  const transport = vi.fn().mockResolvedValueOnce(Response.json({status:"bypass"}))
    .mockResolvedValueOnce(Response.json({}, {status}));
  vi.stubGlobal("fetch",transport);
  vi.mocked(requestAmapWebService).mockResolvedValue({ok:true,data:{status:"1",route:{paths:[]}}});
  const cookie = "rb_session=" + "b".repeat(43);
  const req = new NextRequest("http://localhost/api/amap/route?from=30,104&to=30.01,104.01&mode=driving", {
    headers:{...headers,cookie:cookie+"; rb_login=private; unrelated=private"},
  });
  const result = await amap(req);
  expect(result.status).toBe(status);
  expect(await result.json()).not.toHaveProperty("route");
  for (const [,init] of transport.mock.calls) expect(new Headers(init.headers).get("cookie")).toBe(cookie);
  expect(transport).toHaveBeenCalledTimes(2);
});
