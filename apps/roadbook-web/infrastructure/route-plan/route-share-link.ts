import { isRouteShareCode } from "@/domain/route-planning/route-share-code";

const prefix = "/s/";

export function routeShareLink(origin: string, code: string | undefined) {
  if (!isRouteShareCode(code)) throw new Error("未获取到分享链接");
  return origin + prefix + code;
}

export function routeWorkspaceEntry(url: URL) {
  if (url.pathname.startsWith(prefix)) {
    const code = url.pathname.slice(prefix.length);
    return { token: isRouteShareCode(code) ? code : "", initialPlanId: null };
  }
  // 失效的旧入口只显示不可用，不能回落到私人路线。
  if (url.searchParams.has("r")) return { token: "", initialPlanId: null };
  return { token: null, initialPlanId: url.searchParams.get("plan") };
}
