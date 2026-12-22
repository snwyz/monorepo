import { Button } from "@/components/ui/button";
import { MobiusLoader } from "@/components/ui/mobius-loader";

interface RouteCalculationFeedbackProps {
  returning: boolean;
  completed: number;
  total: number;
  onCancel: () => void;
}

export function RouteCalculationFeedback({ returning, completed, total, onCancel }: RouteCalculationFeedbackProps) {
  const cancelLabel = returning ? "取消返程，保留单程" : "取消路线生成";
  return (
    <section data-glass="surface" className="route-calculation-feedback widget" role="status" aria-live="polite">
      <MobiusLoader />
      <strong>{returning ? "正在规划返程" : "正在规划路线"}</strong>
      {!returning && total > 1 && (
        <span className="route-calculation-feedback__progress" style={{ minWidth: `${String(total).length * 2 + 1}ch` }}>
          {completed}/{total}
        </span>
      )}
      <Button type="button" variant="ghost" className="route-calculation-feedback__cancel"
        aria-label={cancelLabel} title={cancelLabel} onClick={onCancel}>
        取消
      </Button>
    </section>
  );
}
