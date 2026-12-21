import type { WebMapProvider } from "@roadbook/map/web";
import { formatPlanDisplayName, type RoutePlan } from "@/domain/route-planning/model";
import { normalizeRouteLegTravelModes } from "@/domain/route-planning/route-leg-travel-mode";
import type { Content, Saved } from "./cloud-routes";

export function publicationName(plan: RoutePlan) {
  const name = formatPlanDisplayName({
    name: plan.name, updatedAt: plan.updatedAt, startPointName: plan.controlPoints[0]?.name,
    lastControlPointName: plan.controlPoints[plan.controlPoints.length - 1]?.name,
  });
  return name.length <= 200 ? name : "未命名路线";
}

// 保存时取白名单快照。定位结果、缩略图、地图 SDK 对象与本机目录均不参与上传。
export function publicationContent(plan: RoutePlan, provider: WebMapProvider, includeReturn: boolean): Content {
  return {
    name: publicationName(plan), provider, strategy: plan.strategy,
    scope: includeReturn && plan.controlPoints.length >= 2 ? "round-trip" : "one-way",
    controlPoints: plan.controlPoints.map(({ id, name, address, latitude, longitude }) => ({
      id, name, address, latitude: Number(latitude.toFixed(6)), longitude: Number(longitude.toFixed(6)),
    })),
    legTravelModes: normalizeRouteLegTravelModes(plan),
  };
}

type Receipt = Pick<Saved, "id" | "version">;
// 旧版手动保存仅在当前标签页有对应关系，不根据名称或地点猜测归属。
export function legacyReceipt(owner: string, localId: string): Receipt | undefined {
  const key = "roadbook:publication:v1:" + owner + ":" + localId;
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof value?.id === "string" && /^[a-f0-9-]{36}$/i.test(value.id)
      && Number.isSafeInteger(value.version) && value.version > 0) return value;
  } catch { /* 禁用浏览器存储时仅保留本次页面的回执。 */ }
}

export function sameContent(a: Content, b: Content) {
  return a.name === b.name && a.provider === b.provider && a.scope === b.scope && a.strategy === b.strategy
    && a.controlPoints.length === b.controlPoints.length && a.controlPoints.every((p, i) => {
      const q = b.controlPoints[i];
      const key = p.id + ":" + a.controlPoints[(i + 1) % a.controlPoints.length].id;
      return p.id === q.id && p.name === q.name && p.address === q.address
        && p.latitude === q.latitude && p.longitude === q.longitude
        && (a.legTravelModes?.[key] ?? "driving") === (b.legTravelModes?.[key] ?? "driving");
    });
}
