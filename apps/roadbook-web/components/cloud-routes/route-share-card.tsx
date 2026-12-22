import { Clock3, Route, X } from "lucide-react";
import type { ReactNode } from "react";
import type { DrivingRoute, DrivingRouteLeg } from "@roadbook/map/web";
import type { RoutePlan } from "@/domain/route-planning/model";
import { formatRouteDuration } from "./format-route-duration";
import { SharedRouteByline } from "./shared-route-byline";
import { RoutePoints } from "./cloud-route-points";
import { SharedRouteCover } from "./shared-route-cover";
import styles from "./route-share.module.css";

interface Props {
  plan?: RoutePlan;
  route: DrivingRoute | null;
  partialLegs?: DrivingRouteLeg[];
  loadingTrajectory?: boolean;
  failed?: boolean;
  unavailable?: boolean;
  round: boolean;
  sharerAlias?: string;
  onRetry?: () => void;
  onClose: () => void;
  closeLabel?: string;
  children: ReactNode;
}

export function RouteShareCard({
  plan, route, partialLegs, loadingTrajectory, failed, unavailable, round, sharerAlias,
  onRetry, onClose, closeLabel = "返回地图", children,
}: Props) {
  return (
    <section className={styles.panel} aria-label="分享路线" data-opening={(!plan && !failed) || undefined}>
      {!failed && <SharedRouteCover />}
      <button type="button" className={styles.exit} onClick={onClose} aria-label={closeLabel} title={closeLabel}>
        <X size={17} aria-hidden="true" />
      </button>
      <div className={styles.content}>
        {plan && <>
          <h1>{plan.name}</h1>
          <SharedRouteByline sharerAlias={sharerAlias} />
          <div className={styles.summary} role="status">
            {route ? <>
              <span><Route aria-hidden="true" />{(route.distanceMeters / 1000).toFixed(1)} 公里</span>
              <span><Clock3 aria-hidden="true" />约 {formatRouteDuration(route.durationMinutes)}</span>
            </> : onRetry ? (
              <button type="button" className={styles.retry} onClick={onRetry}>路线计算失败，重试</button>
            ) : unavailable ? <span>地图暂不可用，无法加载轨迹</span> : loadingTrajectory ? null : <span>正在计算里程和用时…</span>}
          </div>
        </>}
        {children}
        {plan && <RoutePoints plan={plan} round={round} legs={route?.legs ?? partialLegs} />}
      </div>
    </section>
  );
}
