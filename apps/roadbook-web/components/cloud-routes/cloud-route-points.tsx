import { Bike, CarFront, Footprints } from "lucide-react";
import type { DrivingRoute } from "@roadbook/map/web";
import type { RoutePlan } from "@/domain/route-planning/model";
import { getRouteLegTravelMode, routeTravelModeLabels } from "@/domain/route-planning/route-leg-travel-mode";
import { formatRouteDuration } from "./format-route-duration";
import styles from "./route-share.module.css";

const modeIcons = { driving: CarFront, cycling: Bike, walking: Footprints };

export function RoutePoints({ plan, route, round }: {
  plan: RoutePlan; route: DrivingRoute | null; round: boolean;
}) {
  const points = plan.controlPoints;
  return (
    <section className={styles.itinerary} aria-label="沿途地点">
      <h2>沿途地点<span>共 {points.length} 站</span></h2>
      <ol>{points.map((point, index) => {
        const last = index === points.length - 1;
        const next = points[(index + 1) % points.length];
        const mode = getRouteLegTravelMode(plan, point.id + ":" + next.id);
        const Icon = modeIcons[mode];
        const leg = route?.legs[index];
        const marker = index === 0 ? "起" : last && !round ? "终" : index + 1;
        return (
          <li key={point.id} className={styles.stop}>
            <span className={styles.marker} data-marker={marker}>{marker}</span>
            <strong>{point.name}</strong>
            {point.address && <p>{point.address}</p>}
            {(!last || round) && (
              <div className={styles.leg}>
                <Icon size={15} aria-label={routeTravelModeLabels[mode]} />
                {last && <span>返程</span>}
                {leg && <span>{(leg.distanceMeters / 1000).toFixed(1)} 公里 · {formatRouteDuration(leg.durationMinutes)}</span>}
              </div>
            )}
          </li>
        );
      })}</ol>
    </section>
  );
}
