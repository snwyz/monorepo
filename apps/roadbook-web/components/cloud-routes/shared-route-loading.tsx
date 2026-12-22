import type { useSharedRoute } from "./route-editor";
import styles from "./route-share.module.css";

// 与任务面板同级渲染，避免移动端面板的位移改变屏幕中心。
export function SharedRouteLoading({ access }: { access: ReturnType<typeof useSharedRoute> }) {
  const { plan, geometry, preview, error } = access;
  if (plan ? !geometry.pending : error) return null;
  const completed = geometry.partialLegs?.length ?? 0;
  const total = plan && plan.controlPoints.length - (preview?.content.scope === "round-trip" ? 0 : 1);
  const loop = "M18 9C13 3 11 2 8 2a7 7 0 0 0 0 14c3 0 5-1 10-7S25 2 28 2a7 7 0 0 1 0 14c-3 0-5-1-10-7Z";
  return (
    <div className={styles.progress} role="status" aria-atomic="true">
      <svg viewBox="0 0 36 18" aria-hidden="true">
        <path d={loop} stroke="#8ad6be" />
        <path d={loop} pathLength="100" />
      </svg>
      <span>{plan ? `正在加载轨迹… ${completed}/${total} 段` : "正在加载路线…"}</span>
    </div>
  );
}
