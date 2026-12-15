import { ROUTE_PLAN_CONTROL_POINT_LIMIT, type RoutePlan } from "./model";
import { getRouteLegIds, normalizeRouteLegTravelModes } from "./route-leg-travel-mode";

export const ROUTE_ARCHIVE_MAX_BYTES = 5 * 1024 * 1024;
const MAX_PLANS = 1000;
export interface RoutePlanArchive { format: "roadbook-local-routes"; version: 1; coordinates: "gcj02"; exportedAt: string; plans: RoutePlan[] }
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
function parsePlan(value: unknown): RoutePlan {
  if (!object(value) || value.schemaVersion !== 1 || !identifier(value.id) || !text(value.name, 500) ||
    !Number.isSafeInteger(value.revision) || Number(value.revision) < 0 || typeof value.updatedAt !== "string" ||
    !Number.isFinite(Date.parse(value.updatedAt)) || !["highway", "avoid-highway"].includes(String(value.strategy)) ||
    !Array.isArray(value.controlPoints) || value.controlPoints.length > ROUTE_PLAN_CONTROL_POINT_LIMIT) throw new Error("备份中的路线格式或点数不受当前版本支持");
  const pointIds = new Set<string>();
  const points = value.controlPoints.map(point => {
    if (!object(point) || !identifier(point.id) || pointIds.has(point.id) || !text(point.name, 500) || !text(point.address, 2000) ||
      typeof point.latitude !== "number" || !Number.isFinite(point.latitude) || Math.abs(point.latitude) > 90 ||
      typeof point.longitude !== "number" || !Number.isFinite(point.longitude) || Math.abs(point.longitude) > 180) throw new Error("备份中的控制点无效或重复");
    pointIds.add(point.id);
    return { id: point.id, name: point.name, address: point.address, latitude: point.latitude, longitude: point.longitude };
  });
  const plan: RoutePlan = { id: value.id, name: value.name, revision: Number(value.revision), updatedAt: value.updatedAt, strategy: value.strategy as RoutePlan["strategy"], schemaVersion: 1, controlPoints: points };
  if (value.legTravelModes !== undefined) {
    if (!object(value.legTravelModes)) throw new Error("备份中的出行方式无效");
    const allowed = new Set(getRouteLegIds(points));
    for (const [id, mode] of Object.entries(value.legTravelModes)) if (!allowed.has(id) || !["driving", "cycling", "walking"].includes(String(mode))) throw new Error("备份中的路段关联无效");
    plan.legTravelModes = normalizeRouteLegTravelModes({ ...plan, legTravelModes: value.legTravelModes as RoutePlan["legTravelModes"] });
  }
  // 缩略图和供应商算路结果是可重建数据，不从文件恢复。
  return plan;
}
export function parseRoutePlanArchive(source: string): RoutePlanArchive {
  if (new TextEncoder().encode(source).byteLength > ROUTE_ARCHIVE_MAX_BYTES) throw new Error("备份文件不能超过 5 MB");
  let value: unknown;
  try { value = JSON.parse(source); } catch { throw new Error("文件不是有效的路线备份"); }
  if (!object(value) || value.format !== "roadbook-local-routes" || value.version !== 1 || value.coordinates !== "gcj02" ||
    typeof value.exportedAt !== "string" || !Number.isFinite(Date.parse(value.exportedAt)) || !Array.isArray(value.plans) || value.plans.length > MAX_PLANS) throw new Error("备份版本或坐标格式不受支持");
  const plans = value.plans.map(parsePlan);
  if (new Set(plans.map(plan => plan.id)).size !== plans.length) throw new Error("备份包含重复路线");
  return { format: "roadbook-local-routes", version: 1, coordinates: "gcj02", exportedAt: value.exportedAt, plans };
}
export function serializeRoutePlanArchive(plans: RoutePlan[], now = new Date()): string {
  const source = JSON.stringify({ format: "roadbook-local-routes", version: 1, coordinates: "gcj02", exportedAt: now.toISOString(), plans });
  return JSON.stringify(parseRoutePlanArchive(source));
}
export function copyArchivedPlans(plans: RoutePlan[], newId: () => string, now = new Date()): RoutePlan[] {
  return plans.map(plan => {
    const remap = new Map(plan.controlPoints.map(point => [point.id, newId()]));
    const modes: Record<string, "driving" | "cycling" | "walking"> = {};
    for (const [leg, mode] of Object.entries(plan.legTravelModes ?? {})) {
      const [from, to] = leg.split(":"); modes[`${remap.get(from)}:${remap.get(to)}`] = mode;
    }
    return { ...plan, id: newId(), revision: 0, updatedAt: now.toISOString(), controlPoints: plan.controlPoints.map(point => ({ ...point, id: remap.get(point.id)! })), legTravelModes: modes };
  });
}
