// 仅供离线浏览器回归，隔离地图供应商和真实账号。
import { createRoot } from "react-dom/client";
import { AmapWebAdapter, TencentMapWebAdapter, type WebMapAdapter, type WebMapCanvas, type WebMapOptions } from "@roadbook/map/web";
import "@/app/globals.css";
import "@/components/ui/glass-surfaces.css";
import { RoutePlanningWorkspace } from "@/components/route-planning/route-planning-workspace";

// 七点回归只替代 SDK 画布，保留真实的节流、解码和缓存。
const routing = Reflect.construct(AmapWebAdapter, [{}]) as WebMapAdapter;
const calculateRoute: WebMapAdapter["calculateRoute"] = async (points, strategy, scope, modes, signal, token, cache) => {
  if (token && points.length === 7) return routing.calculateRoute(points, strategy, scope, modes, signal, token, cache);
  if (!token || points.length !== 2) throw new Error("模拟算路失败");
  const [from, to] = points;
  const metrics = { distanceMeters: 105000, durationMinutes: 92, trafficLightCount: null };
  return {
    scope, strategy, ...metrics,
    legs: [{ id: from.id + ":" + to.id, fromControlPointId: from.id, toControlPointId: to.id,
      ...metrics, path: [from, { latitude: 30.2, longitude: 101.4 }, to] }],
  };
};
const adapter = {
  resolveAuthorizedLocation: async () => null,
  resolveCurrentLocation: async () => {
    if (new URLSearchParams(location.search).get("testOrigin") === "precise") {
      return { approximate: false, coordinate: { latitude: 30.6, longitude: 104.1 } };
    }
    throw new Error("无法获取精确位置");
  },
  reverseGeocode: async () => ({ name: "天府广场", address: "天府广场" }),
  createMap(element: HTMLElement, options?: WebMapOptions) {
    element.dataset.created = String(Number(element.dataset.created ?? 0) + 1);
    element.ondblclick = event => options?.onDoubleClick?.({ latitude: 30, longitude: 103 + event.clientX / 1000 });
    queueMicrotask(() => options?.onReady?.());
    const canvas = {
      setRouteLegs(legs) { element.dataset.drawn = String(legs.length); },
      locate: async () => ({ approximate: false, coordinate: { latitude: 30, longitude: 104 } }),
    } as WebMapCanvas;
    return new Proxy(canvas, { get: (target, key) => Reflect.get(target, key) ?? (() => undefined) });
  },
  searchPlaces: async (keyword: string) => [{ id: keyword, name: keyword, address: "测试地点",
    coordinate: { latitude: 30, longitude: keyword === "甲" ? 104 : 105 } }],
  calculateRoute,
};
Object.assign(AmapWebAdapter, { create: async () => adapter });
Object.assign(TencentMapWebAdapter, { create: async () => ({ ...adapter, provider: "tencent" }) });
createRoot(document.body.appendChild(document.createElement("div"))).render(<RoutePlanningWorkspace />);
