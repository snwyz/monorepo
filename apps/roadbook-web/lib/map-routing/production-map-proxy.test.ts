import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as amapSearch } from "@/app/api/amap/suggestion/route";
import { GET as tencentSearch } from "@/app/api/tencent-map/suggestion/route";
import { GET as amapRoute } from "@/app/api/amap/route/route";
import { GET as tencentRoute } from "@/app/api/tencent-map/route/route";
import { GET as amapIp } from "@/app/api/amap/ip-location/route";
import { GET as tencentIp } from "@/app/api/tencent-map/ip-location/route";
import { GET as amapTranslate } from "@/app/api/amap/coordinate-translate/route";
import { GET as tencentTranslate } from "@/app/api/tencent-map/coordinate-translate/route";
import { GET as amapSdk } from "@/app/%5FAMapService/[...path]/route";
import { GET as amapAddress } from "@/app/api/amap/reverse-geocode/route";
import { GET as tencentAddress } from "@/app/api/tencent-map/reverse-geocode/route";

const transport = vi.fn<typeof fetch>();
const request = (path: string) => new NextRequest("https://qqmap.app/api/" + path, {
  headers: { "x-vercel-forwarded-for": "192.0.2.3", cookie: "test=private" },
});
const firstUrl = () => new URL(String(transport.mock.calls[0][0]));

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("SUPPLIER_QUOTA_ENABLED", "1");
  vi.stubEnv("SUPPLIER_BACKEND_URL", "https://quota.example");
  vi.stubEnv("SUPPLIER_GATEWAY_KEY", "b".repeat(64));
  vi.stubEnv("NEXT_PUBLIC_AMAP_KEY", "amap-test");
  vi.stubEnv("AMAP_SK", "amap-test-secret");
  vi.stubEnv("TENCENT_MAP_KEY", undefined);
  vi.stubEnv("NEXT_PUBLIC_TENCENT_MAP_KEY", "tencent-test");
  vi.stubEnv("TENCENT_MAP_SK", "tencent-test-secret");
  vi.stubGlobal("fetch", transport);
});
afterEach(() => {
  transport.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("正式站地图搜索与算路只由 Web 代理", () => {
  it.each([
    ["amap", amapSearch, "restapi.amap.com", "/v3/assistant/inputtips", "104,30"],
    ["tencent-map", tencentSearch, "apis.map.qq.com", "/ws/place/v1/suggestion", "30,104"],
  ] as const)("%s 搜索不申请额度，不回报结果，不透传浏览器凭据", async (provider, search, host, path, location) => {
    transport.mockResolvedValueOnce(Response.json({ tips: [] }));
    const response = await search(request(provider + "/suggestion?q=成都&location=30,104&key=wrong&sig=wrong"));
    expect(response.status).toBe(200);
    expect(transport).toHaveBeenCalledOnce();
    const url = firstUrl();
    expect(url.origin + url.pathname).toBe("https://" + host + path);
    expect(url.searchParams.get("location")).toBe(location);
    expect(url.searchParams.get(provider === "amap" ? "keywords" : "keyword")).toBe("成都");
    expect(url.searchParams.get("key")).toBe(provider === "amap" ? "amap-test" : "tencent-test");
    if (provider === "amap") expect(url.searchParams.get("jscode")).toBe("amap-test-secret");
    else expect(url.searchParams.get("sig")).toMatch(/^[a-f0-9]{32}$/);
    const init = transport.mock.calls[0][1];
    expect(init).toMatchObject({ redirect: "error", cache: "no-store" });
    expect(new Headers(init?.headers).has("cookie")).toBe(false);
  });

  it.each(["driving", "walking", "cycling"])("%s 两家算路不依赖上海配置", async mode => {
    vi.stubEnv("SUPPLIER_BACKEND_URL", undefined);
    const query = "/route?from=30,104&to=30.01,104.01&mode=" + mode;
    transport.mockResolvedValueOnce(Response.json({ status: "1", errcode: 0, data: { paths: [] } }));
    transport.mockResolvedValueOnce(Response.json({ status: 0 }));
    expect((await amapRoute(request("amap" + query))).status).toBe(200);
    expect((await tencentRoute(request("tencent-map" + query))).status).toBe(200);
    const method = mode === "cycling" ? "bicycling" : mode;
    expect(transport.mock.calls.map(([input]) => {
      const u = new URL(String(input));
      return u.origin + u.pathname;
    })).toEqual([
      "https://restapi.amap.com/" + (mode === "cycling" ? "v4" : "v3") + "/direction/" + method,
      "https://apis.map.qq.com/ws/direction/v1/" + method + "/",
    ]);
  });

  it.each([amapSearch, tencentSearch])("拒绝无效关键词，上游错误不泄漏密钥", async search => {
    expect((await search(request("suggestion?q=空"))).status).toBe(400);
    expect(transport).not.toHaveBeenCalled();
    transport.mockRejectedValueOnce(new Error("secret-in-url"));
    const response = await search(request("suggestion?q=成都"));
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("secret-in-url");
  });

  it.each([
    [amapAddress, "restapi.amap.com", "/v3/geocode/regeo", "location", "104,30"],
    [tencentAddress, "apis.map.qq.com", "/ws/geocoder/v1", "location", "30,104"],
    [amapTranslate, "restapi.amap.com", "/v3/assistant/coordinate/convert", "locations", "104,30"],
    [tencentTranslate, "apis.map.qq.com", "/ws/coord/v1/translate", "locations", "30,104"],
  ] as const)("逆地址与转换只发到指定服务 %s %s %s", async (get, host, path, field, location) => {
    expect((await get(request("service?location=91,104"))).status).toBe(400);
    transport.mockResolvedValueOnce(Response.json({}));
    expect((await get(request("service?location=30,104"))).status).toBe(200);
    expect(transport).toHaveBeenCalledOnce();
    expect(firstUrl().host).toBe(host);
    expect(firstUrl().pathname).toBe(path);
    expect(firstUrl().searchParams.get(field)).toBe(location);
  });

  it.each([[amapIp, "restapi.amap.com"], [tencentIp, "apis.map.qq.com"]] as const)("IP 定位使用访客地址且禁止缓存 %s %s", async (get, host) => {
    transport.mockResolvedValueOnce(Response.json({}));
    const response = await get(request("ip-location?ip=8.8.8.8"));
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(transport).toHaveBeenCalledOnce();
    expect(firstUrl().host).toBe(host);
    expect(firstUrl().searchParams.get("ip")).toBe("192.0.2.3");
    expect((await get(new NextRequest("https://qqmap.app/api/ip-location"))).status).toBe(422);
    expect(transport).toHaveBeenCalledOnce();
  });

  it("SDK 只代理允许路径，替换输入的密钥和 IP", async () => {
    const req = request("sdk?ip=8.8.8.8&key=wrong&jscode=wrong");
    expect((await amapSdk(req, { params: Promise.resolve({ path: ["unknown"] }) })).status).toBe(404);
    transport.mockResolvedValueOnce(Response.json({ status: "1" }));
    expect((await amapSdk(req, { params: Promise.resolve({ path: ["v3", "ip"] }) })).status).toBe(200);
    expect(transport).toHaveBeenCalledOnce();
    expect(firstUrl().hostname).toBe("restapi.amap.com");
    expect(firstUrl().searchParams.get("ip")).toBe("192.0.2.3");
    expect(firstUrl().searchParams.get("jscode")).toBe("amap-test-secret");
  });

  it("高德回退到签名模式时仍直连高德且只重试一次", async () => {
    transport.mockResolvedValueOnce(Response.json({ infocode: "10007" }));
    transport.mockResolvedValueOnce(Response.json({ status: "1" }));
    expect((await amapSearch(request("amap/suggestion?q=成都"))).status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(2);
    const second = new URL(String(transport.mock.calls[1][0]));
    expect(second.origin).toBe("https://restapi.amap.com");
    expect(second.searchParams.get("sig")).toMatch(/^[a-f0-9]{32}$/);
    expect(second.searchParams.has("jscode")).toBe(false);
  });
});
