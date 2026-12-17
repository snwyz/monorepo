import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { AmapWebAdapter, TencentMapWebAdapter, type DrivingRoute, type RouteLegCache, type WebMapAdapter, type WebMapProvider } from "@roadbook/map/web";
import { createMapConnection } from "@/application/map-platform/map-connection";
import { routeCalculationIdentity } from "@/domain/route-planning/calculation-context";
import type { RoutePlan } from "@/domain/route-planning/model";
import type { Saved } from "@/infrastructure/route-plan/cloud-routes";

// 一个工作区内复用供应商实例的有界路段缓存。刷新或卸载即释放，不写入本地持久存储。
export const CloudAdapters = createContext<{ adapters: Map<WebMapProvider, WebMapAdapter>; cache: RouteLegCache } | null>(null);
export function useCloudMap(provider: WebMapProvider) {
  const workspace = useContext(CloudAdapters);
  const adapters = workspace?.adapters;
  const [connection] = useState(() => createMapConnection(async p => {
    const cached = adapters?.get(p);
    if (cached) return cached;
    const adapter = await (p === "amap"
      ? AmapWebAdapter.create({ key: process.env.NEXT_PUBLIC_AMAP_KEY ?? "" })
      : TencentMapWebAdapter.create({ key: process.env.NEXT_PUBLIC_TENCENT_MAP_KEY ?? "" }));
    adapters?.set(p, adapter);
    return adapter;
  }));
  const map = useSyncExternalStore(connection.state.subscribe, connection.state.getState, connection.state.getInitialState);
  useEffect(() => {
    connection.select(provider);
    return connection.dispose;
  }, [connection, provider]);
  return { ...map, cache: workspace?.cache };
}
export function draftFrom(saved: Saved): RoutePlan {
  const { name, strategy, controlPoints, legTravelModes } = saved.content;
  return { id: saved.id, name, strategy, controlPoints, legTravelModes, revision: 0, updatedAt: "", schemaVersion: 1 };
}
function identity(plan: RoutePlan, provider: WebMapProvider, round: boolean) {
  return routeCalculationIdentity({ ...plan, id: "" }, provider) + (round ? ":round" : ":one");
}
export function useCloudTrajectory(plan: RoutePlan, round: boolean, map: ReturnType<typeof useCloudMap>, provider: WebMapProvider, shareToken?: string) {
  const key = identity(plan, provider, round);
  const [result, setResult] = useState<{ key: string; route?: DrivingRoute; error?: string }>();
  const [retry, setRetry] = useState(0);
  const { adapter, cache } = map;
  const needsCalculation = plan.controlPoints.length > 1;
  useEffect(() => {
    if (!needsCalculation || !adapter || map.provider !== provider) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      void adapter.calculateRoute(plan.controlPoints, plan.strategy, round ? "round-trip" : "one-way", plan.legTravelModes ?? {}, signal, shareToken, { planId: plan.id, cache })
        .then(route => { if (!signal.aborted) setResult({ key, route }); })
        .catch(() => { if (!signal.aborted) setResult({ key, error: "路线计算失败，请重试" }); });
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
    // 名称、地址等展示字段不参与算路，key 已包含所有算路输入。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter, key, needsCalculation, map.provider, provider, retry, shareToken, cache, plan.id]);
  const route = needsCalculation && result?.key === key ? result.route ?? null : null;
  return { route, pending: needsCalculation && !route, error: needsCalculation && result?.key === key ? result.error : null,
    retry: () => { setResult(undefined); setRetry(n => n + 1); } };
}
