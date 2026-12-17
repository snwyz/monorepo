import type { WebMapProvider } from "@roadbook/map/web";
import { formatPlanDisplayName, type RoutePlan } from "@/domain/route-planning/model";
import { normalizeRouteLegTravelModes } from "@/domain/route-planning/route-leg-travel-mode";
import { cloudClient, CloudRouteError, type Content, type Saved } from "./cloud-routes";

// 点击时取白名单快照。定位结果、缩略图、地图 SDK 对象与本机目录均不参与上传。
export function publicationContent(plan: RoutePlan, provider: WebMapProvider, includeReturn: boolean): Content {
  const name = formatPlanDisplayName({
    name: plan.name, updatedAt: plan.updatedAt, startPointName: plan.controlPoints[0]?.name,
    lastControlPointName: plan.controlPoints[plan.controlPoints.length - 1]?.name,
  });
  return {
    name: name.length <= 200 ? name : "未命名路线", provider, strategy: plan.strategy,
    scope: includeReturn && plan.controlPoints.length >= 2 ? "round-trip" : "one-way",
    controlPoints: plan.controlPoints.map(({ id, name, address, latitude, longitude }) => ({
      id, name, address, latitude: Number(latitude.toFixed(6)), longitude: Number(longitude.toFixed(6)),
    })),
    legTravelModes: normalizeRouteLegTravelModes(plan),
  };
}

type Receipt = Pick<Saved, "id" | "version">;
function readReceipt(key: string): Receipt | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof value?.id === "string" && /^[a-f0-9-]{36}$/i.test(value.id)
      && Number.isSafeInteger(value.version) && value.version > 0) return value;
  } catch { /* 禁用浏览器存储时仅保留本次页面的回执。 */ }
}

function sameContent(a: Content, b: Content) {
  return a.name === b.name && a.provider === b.provider && a.scope === b.scope && a.strategy === b.strategy
    && a.controlPoints.length === b.controlPoints.length && a.controlPoints.every((p, i) => {
      const q = b.controlPoints[i];
      const key = p.id + ":" + a.controlPoints[(i + 1) % a.controlPoints.length].id;
      return p.id === q.id && p.name === q.name && p.address === q.address
        && p.latitude === q.latitude && p.longitude === q.longitude
        && (a.legTravelModes?.[key] ?? "driving") === (b.legTravelModes?.[key] ?? "driving");
    });
}

export class PublicationConflict extends Error {}

// 回执仅关联当前标签页、账号、本机方案。沿用同一个客户端，让失败重试复用幂等键。
export function createLocalPublication(owner: string, localId: string) {
  const key = "roadbook:publication:v1:" + owner + ":" + localId;
  let receipt = readReceipt(key);
  const api = cloudClient(owner, null);
  async function save(content: Content, asNew = false): Promise<Saved> {
    const previous = asNew ? undefined : receipt;
    try {
      if (previous) {
        const current = await api.open(previous.id);
        if (sameContent(current.content, content)) {
          remember(current);
          return current;
        }
        if (current.version !== previous.version) throw new PublicationConflict("云端已有更新，本机修改尚未上传。");
      }
      const result = await api.save(previous?.id ?? "", previous?.version ?? 0, content);
      remember(result);
      return { id: result.id, version: result.version, content };
    } catch (error) {
      if (previous && error instanceof CloudRouteError && [404, 409].includes(error.status)) {
        throw new PublicationConflict("云端路线已更新或删除，本机修改尚未上传。");
      }
      throw error;
    }
  }
  function remember({ id, version }: Receipt) {
    receipt = { id, version };
    try { sessionStorage.setItem(key, JSON.stringify(receipt)); } catch { /* 内存回执仍有效。 */ }
  }
  return { owner, api, save };
}
