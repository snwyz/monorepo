import type { RoutePlan } from "@/domain/route-planning/model";

export type SearchIntent =
  | { kind: "browse" }
  | { kind: "replace"; planId: string; pointId: string; label: string }
  | { kind: "append"; planId: string; lastId?: string; useOrigin?: boolean; label: string }
  | { kind: "insert"; planId: string; fromId: string; toId: string; label: string }
  | { kind: "featured"; routeId: string };

export function acceptsPlace(intent: SearchIntent, plan: RoutePlan | null, featuredId?: string) {
  if (intent.kind === "featured") return intent.routeId === featuredId;
  if (featuredId) return false;
  if (intent.kind === "browse") return true;
  if (plan?.id !== intent.planId) return false;
  const points = plan.controlPoints;
  if (intent.kind === "replace") return points.some(p => p.id === intent.pointId);
  if (intent.kind === "append") return points[points.length - 1]?.id === intent.lastId;
  return points.some((p, i) => p.id === intent.fromId && points[(i + 1) % points.length].id === intent.toId);
}
