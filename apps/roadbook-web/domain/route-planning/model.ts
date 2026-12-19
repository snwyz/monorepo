import type { DrivingStrategy, MapCoordinate, RouteLegTravelModes, WebMapProvider } from "@roadbook/map/web";

export interface RoutePlanThumbnail {
  inputIdentity: string;
  mapProvider: WebMapProvider;
  paths: [number, number][][];
}

export type RoutePlanStrategy = Exclude<DrivingStrategy, "recommend">;

export function normalizeRoutePlanStrategy(value: unknown): RoutePlanStrategy {
  return value === "avoid-highway" ? "avoid-highway" : "highway";
}

export interface ControlPoint extends MapCoordinate {
  id: string;
  name: string;
  address: string;
}

export interface RoutePlan {
  id: string;
  name: string;
  strategy: RoutePlanStrategy;
  controlPoints: ControlPoint[];
  provider?: WebMapProvider;
  includeReturn?: boolean;
  revision: number;
  updatedAt: string;
  schemaVersion: 1;
  thumbnail?: RoutePlanThumbnail;
  legTravelModes?: RouteLegTravelModes;
}

export interface RoutePlanSummary {
  id: string;
  name: string;
  controlPointCount: number;
  countUnknown?: boolean;
  startPointName?: string;
  lastControlPointName?: string;
  updatedAt: string;
  schemaVersion: 1;
  loadable: boolean;
  thumbnail?: RoutePlanThumbnail;
}

export type RouteCalculationStatus =
  | "idle"
  | "waiting-for-points"
  | "cancelled"
  | "updating"
  | "ready"
  | "failed";

export type DraftStatus = "idle" | "saving" | "saved" | "failed";

export const ROUTE_PLAN_CONTROL_POINT_LIMIT = 20;

// 与服务端六位小数的坐标精度保持一致，返程不参与建档判断。
export function hasRouteLeg(points: readonly MapCoordinate[]) {
  if (points.length < 2 || points.length > ROUTE_PLAN_CONTROL_POINT_LIMIT) return false;
  const position = (p: MapCoordinate) => Number(p.latitude.toFixed(6)) + "," + Number(p.longitude.toFixed(6));
  return points.every(p => Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180
    && Number.isFinite(p.latitude) && Number.isFinite(p.longitude))
    && points.some(p => position(p) !== position(points[0]));
}

export function createRoutePlan(id: string, now = new Date()): RoutePlan {
  return {
    id,
    name: "未命名路线",
    strategy: "highway",
    controlPoints: [],
    revision: 0,
    updatedAt: now.toISOString(),
    schemaVersion: 1,
  };
}

export function reviseRoutePlan(
  plan: RoutePlan,
  change: (draft: RoutePlan) => RoutePlan,
): RoutePlan {
  const next = change(plan);
  return {
    ...next,
    revision: plan.revision + 1,
    updatedAt: new Date().toISOString(),
  };
}

export function insertControlPointIntoRouteLeg(
  controlPoints: ControlPoint[],
  fromControlPointId: string,
  toControlPointId: string,
  controlPoint: ControlPoint,
) {
  if (controlPoints.length >= ROUTE_PLAN_CONTROL_POINT_LIMIT) return null;
  const fromIndex = controlPoints.findIndex((point) => point.id === fromControlPointId);
  if (fromIndex < 0 || controlPoints.length === 0) return null;
  const expectedToIndex = (fromIndex + 1) % controlPoints.length;
  if (controlPoints[expectedToIndex]?.id !== toControlPointId) return null;
  const insertionIndex = fromIndex + 1;
  return [
    ...controlPoints.slice(0, insertionIndex),
    controlPoint,
    ...controlPoints.slice(insertionIndex),
  ];
}

export function formatPlanUpdatedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间未知";
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

export function formatPlanDisplayName(
  plan: Pick<RoutePlan, "name" | "updatedAt"> &
    Partial<Pick<RoutePlanSummary, "startPointName" | "lastControlPointName">>,
) {
  const name = plan.name.trim();
  if (name && name !== "未命名路线") return name;

  const startPointName = plan.startPointName?.trim();
  const lastControlPointName = plan.lastControlPointName?.trim();
  if (startPointName && lastControlPointName && startPointName !== lastControlPointName) {
    return `${startPointName} → ${lastControlPointName}`;
  }
  return startPointName || "未命名路线";
}

export function formatPlanUpdatedTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间未知";
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${hour}:${minute}`;
}

export function getPlanUpdatedDateKey(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown";
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export function formatPlanUpdatedDateHeading(value: string, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "日期未知";

  const dateStart = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterdayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const calendarLabel = `${date.getMonth() + 1}月${date.getDate()}日`;

  if (dateStart.getTime() === todayStart.getTime()) return `今天 · ${calendarLabel}`;
  if (dateStart.getTime() === yesterdayStart.getTime()) return `昨天 · ${calendarLabel}`;
  if (date.getFullYear() === now.getFullYear()) return calendarLabel;
  return `${date.getFullYear()}年${calendarLabel}`;
}
