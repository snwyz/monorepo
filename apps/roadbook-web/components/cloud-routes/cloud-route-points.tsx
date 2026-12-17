import { useEffect, useState } from "react";
import type { PlaceCandidate, WebMapAdapter, RouteTravelMode, DrivingRoute } from "@roadbook/map/web";
import type { RoutePlan } from "@/domain/route-planning/model";
import { changeRouteLegTravelMode, getRouteLegTravelMode, routeTravelModeLabels } from "@/domain/route-planning/route-leg-travel-mode";
import styles from "./cloud.module.css";

export function PointSearch({ adapter, add }: { adapter: WebMapAdapter | null; add: (p: PlaceCandidate) => void }) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<PlaceCandidate[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    if (!query.trim() || !adapter) return;
    const timer = setTimeout(() => {
      void adapter.searchPlaces(query.trim()).then(found => {
        if (!current) return;
        setItems(found.slice(0, 6));
        if (!found.length) setError("没有找到地点");
      }).catch(() => { if (current) setError("搜索失败，请重试"); });
    }, 400);
    return () => { current = false; clearTimeout(timer); };
  }, [adapter, query]);
  return <>
    <input aria-label="搜索并添加地点" placeholder="搜索并添加地点" maxLength={100} disabled={!adapter} value={query}
      onChange={e => { setQuery(e.target.value); setItems([]); setError(""); }} />
    {error && <small role="status">{error}</small>}
    {items.map(p => <button type="button" className={styles.row} key={p.id} onClick={() => { add(p); setItems([]); setQuery(""); }}>
      {p.name}<small>{p.address}</small></button>)}
  </>;
}

export function RoutePoints({ plan, route, round, edit }: {
  plan: RoutePlan; route: DrivingRoute | null; round: boolean; edit?: (p: RoutePlan) => void;
}) {
  const points = plan.controlPoints;
  const move = (index: number, to: number) => {
    const next = points.slice();
    const [point] = next.splice(index, 1);
    if (to >= 0) next.splice(to, 0, point);
    edit?.({ ...plan, controlPoints: next });
  };
  return <ol>{points.map((p, i) => {
    const next = points[(i + 1) % points.length];
    const id = p.id + ":" + next.id;
    const mode = getRouteLegTravelMode(plan, id);
    const leg = route?.legs[i];
    return <li key={p.id}>
      <div className={styles.line}>
        <strong>{i + 1}. {p.name}</strong>
        {edit && <>
          <button disabled={!i} aria-label={"上移" + p.name} onClick={() => move(i, i - 1)}>↑</button>
          <button disabled={i === points.length - 1} aria-label={"下移" + p.name} onClick={() => move(i, i + 1)}>↓</button>
          <button aria-label={"移除" + p.name} onClick={() => move(i, -1)}>×</button>
        </>}
      </div>
      <small>{p.address}</small>
      {(i < points.length - 1 || round) && <div className={styles.line}>
        {edit ? <select aria-label={p.name + "到" + next.name} value={mode} onChange={e => edit(changeRouteLegTravelMode(plan, id, e.target.value as RouteTravelMode))}>
          {Object.entries(routeTravelModeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select> : routeTravelModeLabels[mode]}
        <small>{i === points.length - 1 ? "返程" : ""} {leg && (leg.distanceMeters / 1000).toFixed(1) + " 公里 · " + leg.durationMinutes + " 分钟"}</small>
      </div>}
    </li>;
  })}</ol>;
}
