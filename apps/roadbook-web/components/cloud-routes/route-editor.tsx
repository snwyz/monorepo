import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { RouteLegCache } from "@roadbook/map/web";
import { flushSync } from "react-dom";
import { useAccountAccess } from "@/components/identity-access/account-entry";
import { cloudClient, type Preview } from "@/infrastructure/route-plan/cloud-routes";
import type { useRoutePlanningWorkspace } from "@/hooks/use-route-planning-workspace";
import { useCloudTrajectory } from "@/hooks/use-cloud-trajectory";
import { createRoutePlan } from "@/domain/route-planning/model";

export function openRouteWorkspace(planId?: string) {
  window.history.replaceState(null, "", planId ? "/?plan=" + encodeURIComponent(planId) : "/");
  window.dispatchEvent(new PopStateEvent("popstate"));
}

type Access = { preview?: Preview; error?: string; denied?: number; retryAt?: number };
export function useSharedRoute(token: string | null, workspace: ReturnType<typeof useRoutePlanningWorkspace>) {
  const { account, refresh } = useAccountAccess();
  const owner = account?.id;
  const { api, sharedCache } = useMemo(() => ({
    api: cloudClient(owner, token),
    sharedCache: new RouteLegCache(),
  }), [owner, token]);
  useLayoutEffect(() => () => sharedCache.clear(), [sharedCache]);
  const [epoch, setEpoch] = useState(0);
  const [hidden, setHidden] = useState(() => typeof document !== "undefined" && document.hidden);
  const access = useMemo(() => ({ api, owner, token, epoch, hidden }), [api, owner, token, epoch, hidden]);
  const [state, setState] = useState<Access & { access: typeof access }>();
  const [completed, setCompleted] = useState<{ api: typeof api; id: string }>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const eligible = Boolean(token && !hidden);
  const current = eligible && state?.access === access ? state : undefined;
  const preview = current?.preview;
  const active = useRef(access);
  useLayoutEffect(() => {
    active.current = access;
    return () => { active.current = { ...access }; };
  }, [access]);
  if (state && state.access !== access) setState(undefined);
  const deny = useCallback((status: number) => {
    if (active.current !== access) return;
    sharedCache.clear();
    setState({ access, denied: status, error: status === 404 ? "分享路线不可用" : "请重新验证登录状态" });
    if (status === 401 || status === 403) void refresh();
  }, [access, refresh, sharedCache]);
  useEffect(() => {
    if (token === null) return;
    const hide = () => flushSync(() => setHidden(true));
    // 初次 pageshow 和重复的可见通知不应重新发起详情请求。
    const show = () => { if (!document.hidden) setHidden(false); };
    const visibility = () => document.hidden ? hide() : show();
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [token]);
  const { setMapProvider, mapProvider, adapter } = workspace;
  useEffect(() => {
    if (!eligible || document.hidden) return;
    let live = true;
    void api.preview().then(value => {
      if (!live || active.current !== access) return;
      setState({ access, preview: value });
    }).catch(e => {
      if (!live) return;
      if ([401,403,404].includes(e.status)) deny(e.status);
      else if (e.status === 429) setState({ access, error: "请求频繁，请稍后重试", retryAt: e.retryAt });
      else setState({ access, error: "读取分享失败，请重试" });
    });
    return () => { live = false; };
  }, [access, api, eligible, deny]);
  useEffect(() => {
    if (preview && mapProvider !== preview.content.provider) setMapProvider(preview.content.provider);
  }, [preview, mapProvider, setMapProvider]);
  const sameProvider = preview?.content.provider === mapProvider;
  const geometry = useCloudTrajectory(preview, token, sameProvider ? adapter : null, deny, sharedCache,
    sameProvider && workspace.mapStatus === "unavailable");
  const plan = useMemo(() => preview && ({ ...createRoutePlan("preview"), ...preview.content }), [preview]);
  // 已确认副本后只允许打开原回执，不因为切后台或读取失败再次创建。
  useEffect(() => {
    if (completed?.api === api && !hidden) openRouteWorkspace(completed.id);
  }, [api, completed, hidden]);
  if (completed && completed.api !== api) setCompleted(undefined);
  async function fork() {
    if (!owner || completed || !preview?.allowFork || lock.current || active.current !== access) return;
    lock.current = true;
    setBusy(true);
    try {
      const saved = await api.fork();
      if (active.current.api === api) setCompleted({ api, id: saved.id });
    } catch (e) {
      if (active.current !== access) return;
      const status = (e as { status?: number }).status;
      if (status && [401,403,404].includes(status)) deny(status);
      else setState({ access, preview, error: "保存失败，请重试" });
    } finally { lock.current = false; setBusy(false); }
  }
  const unavailable = token === "" || current?.denied === 404;
  return { token, preview, plan, geometry, busy, fork, error: unavailable ? "分享路线不可用" : current?.error,
    retryAt: current?.retryAt, retry: unavailable ? undefined : () => setEpoch(n => n + 1) };
}
