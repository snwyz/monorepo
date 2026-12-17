import type { DrivingRoute } from "@roadbook/map/web";
import type { RoutePlan } from "@/domain/route-planning/model";
import { getRouteLegTravelMode, routeTravelModeLabels } from "@/domain/route-planning/route-leg-travel-mode";
import styles from "./cloud.module.css";

export function RoutePoints({ plan, route, round }: {
  plan: RoutePlan; route: DrivingRoute | null; round: boolean;
}) {
  const points = plan.controlPoints;
  return <ol>{points.map((point, index) => {
    const next = points[(index + 1) % points.length];
    const mode = getRouteLegTravelMode(plan, point.id + ":" + next.id);
    const leg = route?.legs[index];
    return <li key={point.id}>
      <strong>{index + 1}. {point.name}</strong>
      <small>{point.address}</small>
      {(index < points.length - 1 || round) && <div className={styles.line}>
        {routeTravelModeLabels[mode]}
        <small>{index === points.length - 1 ? "返程" : ""} {leg && (leg.distanceMeters / 1000).toFixed(1) + " 公里 · " + leg.durationMinutes + " 分钟"}</small>
      </div>}
    </li>;
  })}</ol>;
}
