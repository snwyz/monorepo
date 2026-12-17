import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as getWeather } from "@/app/api/weather/forecast/route";
import { POST as findStations } from "@/app/api/route-charging/tesla/route";
import { GET as stationDetails } from "@/app/api/route-charging/tesla/[stationId]/route";
import { POST as elevation } from "@/app/api/elevation-analysis/route";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (load: unknown) => load }));

const transport = vi.fn<typeof fetch>();
const point = { latitude: 30, longitude: 104 };
function request(path: string, body?: unknown) {
  return new NextRequest("https://qqmap.app/api/" + path, {
    headers: { Origin: "https://qqmap.app", "x-vercel-forwarded-for": "192.0.2.4" },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
}
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ELEVATION_PUBLIC_API_ENABLED", "1");
  vi.stubEnv("NEXT_PUBLIC_TENCENT_MAP_KEY", "test");
  vi.stubEnv("TENCENT_MAP_SK", "test-secret");
  vi.stubEnv("SUPPLIER_BACKEND_URL", undefined);
  vi.stubGlobal("fetch", transport);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  transport.mockReset();
});

it("天气走腾讯签名接口，保留半小时缓存", async () => {
  const day = { weather: "晴", temperature: 18 };
  const infos = [{ date: "2026-12-15", day, night: day }];
  transport.mockResolvedValueOnce(Response.json({ status: 0, result: { forecast: [{ infos }] } }));
  const response = await getWeather(request("weather/forecast?latitude=30&longitude=104"));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("s-maxage=1800");
  expect((await response.json()).days).toHaveLength(1);
  expect(transport).toHaveBeenCalledOnce();
  const url = new URL(String(transport.mock.calls[0][0]));
  expect(url.origin + url.pathname).toBe("https://apis.map.qq.com/ws/weather/v1/");
  expect(url.searchParams.get("sig")).toMatch(/^[a-f0-9]{32}$/);
});

it("超充目录与详情复用缓存，轨迹不发给特斯拉", async () => {
  transport.mockResolvedValueOnce(Response.json([{
    trt_id: "123", location_id: "test", qq_lat: 30, qq_lng: 104,
    data: [{ location_type: "supercharger", title: "测试站点" }],
  }])).mockResolvedValueOnce(Response.json({ trtid: 123, allChargerCount: 3 }));
  const path = [point, { latitude: 30.01, longitude: 104.01 }];
  const result = await findStations(request("route-charging/tesla", { path }));
  expect((await result.json()).stations).toHaveLength(1);
  const get = () => stationDetails(request("route-charging/tesla/test"), { params: Promise.resolve({ stationId: "test" }) });
  expect((await get()).status).toBe(200);
  expect((await get()).status).toBe(200);
  expect(transport.mock.calls.map(([url]) => String(url))).toEqual([
    "https://apigateway-socialconnect-api.tesla.cn/ext/v2/findus/get",
    "https://apigateway-socialconnect-api.tesla.cn/ext/v1/site/details?trtid=123&ctype=s",
  ]);
  for (const [, init] of transport.mock.calls) expect(init?.body).toBeUndefined();
});

it("海拔单批去重、按序回填、串行等待、429 冷却期间仅返回缓存点", async () => {
  vi.useFakeTimers();
  transport.mockImplementationOnce(async (url, init) => {
    expect(String(url)).toBe("https://api.opentopodata.org/v1/srtm30m");
    const { locations } = JSON.parse(String(init?.body));
    expect(locations).not.toContain("|");
    const [lat, lng] = locations.split(",").map(Number);
    return Response.json({ status: "OK", results: [{ dataset: "srtm30m", location: { lat, lng }, elevation: 502 }] });
  }).mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after": "30" } }));
  const query = (latitude: number) => elevation(request("elevation-analysis", { coordinates: [{ ...point, latitude }, { ...point, latitude }] }));
  expect((await (await query(30)).json()).elevations).toEqual([502, 502]);
  const next = query(31);
  await vi.advanceTimersByTimeAsync(1099);
  expect(transport).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect((await next).status).toBe(429);
  expect((await query(32)).status).toBe(429);
  expect((await query(30)).status).toBe(200);
  expect(transport).toHaveBeenCalledTimes(2);
});
