import { useMemo, type ReactNode } from "react";
import { RouteMap } from "@/components/route-presentation/route-map";
import { draftFrom, useCloudMap, useCloudTrajectory } from "@/hooks/use-cloud-trajectory";
import type { Saved } from "@/infrastructure/route-plan/cloud-routes";
import { RoutePoints } from "./cloud-route-points";
import styles from "./cloud.module.css";

export function openRouteWorkspace(planId?: string) {
  window.history.replaceState(null, "", planId ? "/?plan=" + encodeURIComponent(planId) : "/");
  window.dispatchEvent(new PopStateEvent("popstate"));
}

const noop = () => {};
interface Props {
  initial: Saved;
  shareToken: string;
  children?: ReactNode;
}

export function SharedRoutePreview({ initial, shareToken, children }: Props) {
  const plan = useMemo(() => draftFrom(initial), [initial]);
  const round = initial.content.scope === "round-trip";
  const provider = initial.content.provider;
  const map = useCloudMap(provider);
  const geometry = useCloudTrajectory(plan, round, map, provider, shareToken);
  const { route } = geometry;
  return <main className="planning-workspace">
    <RouteMap providerControl={null} mobileOcclusion={typeof window === "undefined" ? 0 : window.innerHeight * 0.5}
      adapter={map.adapter} provider={map.provider} controlPoints={plan.controlPoints} route={route}
      selectedControlPointId={null} selectedRouteLegId={null} routeUpdating={geometry.pending}
      focusControlPointRequest={null} fitRoutePlanRequest={{ planId: plan.id, sequence: 1 }}
      featuredRouteId={null} featuredRoads={[]} featuredControlPoints={[]} featuredMarkers={[]} featuredFocusRequest={null}
      chargingStations={[]} chargingFocusRequest={null} onSelectChargingStation={noop}
      onDoubleClick={noop} onClearRouteLegSelection={noop} onSelectControlPoint={noop} onSelectRouteLeg={noop}
      onSelectFeaturedControlPoint={noop} onSelectFeaturedMarker={noop} onInsertRouteLegControlPoint={noop} />
    <aside className={styles.panel} data-glass="desktop" aria-label="分享路线">
      <fieldset>
        <div className={styles.line}>
          <button type="button" onClick={() => openRouteWorkspace()}>返回地图</button>
          <small>只读分享 · V{initial.version}</small>
        </div>
        <h1>{plan.name}</h1>
        {route && <p><strong>{(route.distanceMeters / 1000).toFixed(1)} 公里</strong> · 约 {route.durationMinutes} 分钟 · {round ? "往返" : "单程"}</p>}
        {map.status === "unavailable" && <p role="alert">地图加载失败，仍可查看和保存地点。</p>}
        {geometry.error ? <button onClick={geometry.retry}>{geometry.error}</button> : geometry.pending && map.adapter && <p>正在计算路线…</p>}
        {children}
        <RoutePoints plan={plan} round={round} route={route} />
      </fieldset>
    </aside>
  </main>;
}
