import { useEffect, useState, type ReactNode } from "react";
import type { MapCoordinate, PlaceCandidate } from "@roadbook/map/web";
import { RouteMap } from "@/components/route-presentation/route-map";
import { normalizeRouteLegTravelModes } from "@/domain/route-planning/route-leg-travel-mode";
import { ROUTE_PLAN_CONTROL_POINT_LIMIT, type RoutePlan } from "@/domain/route-planning/model";
import { draftFrom, useCloudMap, useCloudTrajectory } from "@/hooks/use-cloud-trajectory";
import type { cloudClient, Content, Saved } from "@/infrastructure/route-plan/cloud-routes";
import { PointSearch, RoutePoints } from "./cloud-route-points";
import { VersionActions } from "./version-actions";
import styles from "./cloud.module.css";

const noop = () => {};
interface Props {
  api: ReturnType<typeof cloudClient>; initial: Saved; readOnly?: boolean; shareToken?: string; children?: ReactNode;
  onClose?: () => void; onOpen?: (route: Saved) => void;
}
export function CloudRouteEditor({ api, initial, readOnly, shareToken, children, onClose, onOpen }: Props) {
  const [plan, setPlan] = useState(() => draftFrom(initial));
  const [round, setRound] = useState(initial.content.scope === "round-trip");
  const [saved, setSaved] = useState(initial);
  const [provider, setProvider] = useState(initial.content.provider);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [page, setPage] = useState<"edit" | "history" | "share">("edit");
  const map = useCloudMap(provider);
  const geometry = useCloudTrajectory(plan, round, map, provider, shareToken);
  const { route } = geometry;
  const dirty = !readOnly && (!saved.version || plan.revision > 0 || provider !== saved.content.provider
    || round !== (saved.content.scope === "round-trip"));
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function edit(next: RoutePlan) {
    if (busy || readOnly) return;
    setPlan({ ...next, revision: plan.revision + 1, legTravelModes: normalizeRouteLegTravelModes(next) });
    if (next.controlPoints.length < 2) setRound(false);
    setMessage("");
  }
  const canAdd = !readOnly && !busy && page === "edit" && plan.controlPoints.length < ROUTE_PLAN_CONTROL_POINT_LIMIT;
  function add(p: PlaceCandidate) {
    if (canAdd) edit({ ...plan, controlPoints: [...plan.controlPoints, {
      id: crypto.randomUUID(), name: p.name, address: p.address ?? "",
      latitude: Number(p.coordinate.latitude.toFixed(6)), longitude: Number(p.coordinate.longitude.toFixed(6)),
    }] });
  }
  function place(coordinate: MapCoordinate) {
    if (canAdd) add({ id: "", name: "地图选点 " + (plan.controlPoints.length + 1), coordinate, address: "" });
  }
  async function run(task: () => Promise<void>) {
    setBusy(true); setMessage("");
    try { await task(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "云端操作失败，请重试"); }
    finally { setBusy(false); }
  }
  function save() {
    void run(async () => {
      const content: Content = { name: plan.name.trim(), strategy: plan.strategy, controlPoints: plan.controlPoints,
        legTravelModes: plan.legTravelModes, provider, scope: round ? "round-trip" : "one-way" };
      const result = await api.save(saved.id, saved.version, content);
      const next = { id: result.id, version: result.version, content };
      if (saved.id !== next.id) map.cache?.clear(saved.id);
      setSaved(next); setPlan(draftFrom(next)); setMessage("已保存至云端");
    });
  }
  return <main className="planning-workspace">
    <RouteMap providerControl={null} mobileOcclusion={typeof window === "undefined" ? 0 : window.innerHeight * 0.5}
      adapter={map.adapter} provider={map.provider} controlPoints={plan.controlPoints} route={route}
      selectedControlPointId={null} selectedRouteLegId={null} routeUpdating={geometry.pending}
      focusControlPointRequest={null} fitRoutePlanRequest={{ planId: plan.id, sequence: 1 }}
      featuredRouteId={null} featuredRoads={[]} featuredControlPoints={[]} featuredMarkers={[]} featuredFocusRequest={null}
      chargingStations={[]} chargingFocusRequest={null} onSelectChargingStation={noop}
      onDoubleClick={place} onClearRouteLegSelection={noop} onSelectControlPoint={noop} onSelectRouteLeg={noop}
      onSelectFeaturedControlPoint={noop} onSelectFeaturedMarker={noop} onInsertRouteLegControlPoint={noop} />
    <aside className={styles.panel} data-glass="desktop" aria-label={readOnly ? "分享路线" : "云端路线"}>
      <fieldset disabled={busy}>
        <div className={styles.line}>
          {readOnly ? <a href="/">返回地图</a> : <button onClick={() => {
            if (page !== "edit") { setPage("edit"); setMessage(""); }
            else if (!dirty || window.confirm("放弃尚未保存的云端编辑？")) onClose?.();
          }}>‹ {page === "edit" ? "我的云端路线" : "返回编辑"}</button>}
          <small>{readOnly ? "只读分享" : dirty ? "尚未保存" : "已保存"} {saved.version > 0 && "· V" + saved.version}</small>
        </div>
        {busy && <p role="status">正在处理…</p>}
        {message && <p role="status">{message}</p>}
        {page !== "edit" ? <VersionActions page={page} api={api} saved={saved} run={run} onOpen={onOpen!} /> : <>
          {readOnly ? <h1>{plan.name}</h1> : <input aria-label="路线名称" value={plan.name} maxLength={200} onChange={e => edit({ ...plan, name: e.target.value })} />}
          {route && <p><strong>{(route.distanceMeters / 1000).toFixed(1)} 公里</strong> · 约 {route.durationMinutes} 分钟 · {round ? "往返" : "单程"}</p>}
          {map.status === "unavailable" && <p role="alert">地图加载失败，仍可查看和保存地点。</p>}
          {geometry.error ? <button onClick={geometry.retry}>{geometry.error}</button> : geometry.pending && map.adapter && <p>正在计算路线…</p>}
          {children}
          {!readOnly && <>
            <div className={styles.line}>
              <button className={styles.primary} disabled={!dirty || !plan.name.trim()} onClick={save}>保存路线</button>
              <button disabled={dirty} onClick={() => { setMessage(""); setPage("share"); }}>分享</button>
              <button disabled={dirty} onClick={() => { setMessage(""); setPage("history"); }}>历史版本</button>
            </div>
            <div className={styles.line}>
              <select aria-label="地图来源" value={provider} onChange={e => setProvider(e.target.value === "amap" ? "amap" : "tencent")}>
                <option value="amap">高德</option><option value="tencent">腾讯</option>
              </select>
              <select aria-label="驾车策略" value={plan.strategy} onChange={e => edit({ ...plan, strategy: e.target.value === "highway" ? "highway" : "avoid-highway" })}>
                <option value="highway">高速优先</option><option value="avoid-highway">不走高速</option>
              </select>
              <button disabled={plan.controlPoints.length < 2} aria-pressed={round} onClick={() => setRound(!round)}>{round ? "取消返程" : "加返程"}</button>
            </div>
            {canAdd ? <PointSearch adapter={map.adapter} add={add} /> : <small>已达到控制点上限</small>}
          </>}
          <RoutePoints plan={plan} round={round} route={route} edit={readOnly ? undefined : edit} />
          {!readOnly && Boolean(saved.version) && <button className={styles.danger} onClick={() => {
            if (window.confirm("删除这条云端路线并取消所有分享？已保存的独立副本不受影响。"))
              void run(async () => { await api.remove(saved.id, saved.version); map.cache?.clear(saved.id); onClose?.(); });
          }}>删除路线</button>}
        </>}
      </fieldset>
    </aside>
  </main>;
}
