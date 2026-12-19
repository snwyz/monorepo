"use client";

import { SlidersHorizontal } from "lucide-react";
import { ROUTE_PLAN_CONTROL_POINT_LIMIT, type DraftStatus, type RoutePlanStrategy } from "@/domain/route-planning/model";

import { UndoIcon } from "@/components/ui/icons";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
interface RouteStrategySelectorProps {
  pointCount: number;
  onSync?: () => void;
  signedIn: boolean;
  strategy: RoutePlanStrategy;
  draftStatus: DraftStatus;
  syncStatus?: "offline" | "pending" | "synced" | "failed";
  canUndo: boolean;
  onStrategyChange: (strategy: RoutePlanStrategy) => void;
  onUndo: () => void;
  onRetrySave: () => void;
}

const labels: Record<RoutePlanStrategy, string> = {
  highway: "高速优先",
  "avoid-highway": "不走高速",
};

export function RouteStrategySelector({
  pointCount, strategy, draftStatus, syncStatus, canUndo, onStrategyChange,
  onUndo, onRetrySave, onSync, signedIn,
}: RouteStrategySelectorProps) {
  return (
    <section className="route-preferences" aria-label="路线操作">
      {pointCount >= 2 && <>
        <Select value={strategy} onValueChange={(value) => onStrategyChange(value as RoutePlanStrategy)}>
          <SelectTrigger className="strategy-selector__select-trigger" aria-label={`路线偏好，当前${labels[strategy]}`}>
            <SlidersHorizontal size={15} aria-hidden="true" />路线偏好
          </SelectTrigger>
          <SelectContent className="strategy-selector__select-content" align="start">
            {Object.entries(labels).map(([value, label]) => (
              <SelectItem value={value} key={value}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="count-badge">{pointCount}/{ROUTE_PLAN_CONTROL_POINT_LIMIT}</span>
      </>}
      {onSync && <button type="button" onClick={onSync}>{signedIn ? "同步到账号" : "登录并同步"}</button>}
      {canUndo && <button type="button" onClick={onUndo} className="undo-button" title="撤销最近一次编辑"><UndoIcon />撤销</button>}
      {draftStatus === "failed" ? (
        <div className="route-preferences__error" role="alert">
          暂存失败，最新编辑仍保留
          <button type="button" onClick={onRetrySave}>重试暂存</button>
        </div>
      ) : syncStatus === "offline" && draftStatus === "saved" ? (
        <span className="route-preferences__error" role="status">已暂存到本机，未同步</span>
      ) : null}
    </section>
  );
}
