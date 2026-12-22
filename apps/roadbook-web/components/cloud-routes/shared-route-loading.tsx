import { MobiusLoader } from "@/components/ui/mobius-loader";
import type { useSharedRoute } from "./route-editor";
import styles from "./route-share.module.css";

// 与任务面板同级渲染，避免移动端面板的位移改变屏幕中心。
export function SharedRouteLoading({ access }: { access: ReturnType<typeof useSharedRoute> }) {
  const { plan, geometry, preview, error } = access;
  if (plan ? !geometry.pending : error) return null;
  const completed = geometry.partialLegs?.length ?? 0;
  const total = plan && plan.controlPoints.length - (preview?.content.scope === "round-trip" ? 0 : 1);
  return (
    <div className={styles.progress} role="status" aria-atomic="true">
      <MobiusLoader />
      <span>{plan ? `加载路线 · ${completed}/${total}` : "正在加载路线…"}</span>
    </div>
  );
}
