// 仅供离线浏览器回归，隔离地图供应商和真实账号。
import { createRoot } from "react-dom/client";
import { AmapWebAdapter, type WebMapCanvas, type WebMapOptions } from "@roadbook/map/web";
import "@/app/globals.css";
import "@/components/ui/glass-surfaces.css";
import { RoutePlanningWorkspace } from "@/components/route-planning/route-planning-workspace";

const adapter = {
  resolveInitialLocation: async () => null,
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
    return new Proxy({} as WebMapCanvas, { get: () => () => undefined });
  },
  searchPlaces: async (keyword: string) => [{ id: keyword, name: keyword, address: "测试地点",
    coordinate: { latitude: 30, longitude: keyword === "甲" ? 104 : 105 } }],
  calculateRoute: async () => { throw new Error("模拟算路失败"); },
};
Object.assign(AmapWebAdapter, { create: async () => adapter });
createRoot(document.body.appendChild(document.createElement("div"))).render(<RoutePlanningWorkspace />);
