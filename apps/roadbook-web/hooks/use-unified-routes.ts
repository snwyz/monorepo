"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { AccountRouteLibrary } from "@/application/route-plan/account-route-library";
import { appToast } from "@/components/ui/toast-store";
import type { useRoutePlanningWorkspace } from "./use-route-planning-workspace";

const subscribeEmpty = () => () => {};
const emptySnapshot = () => undefined;

export function useUnifiedRoutes(workspace: ReturnType<typeof useRoutePlanningWorkspace>, owner?: string) {
  const library = useMemo(() => owner ? new AccountRouteLibrary(owner) : undefined, [owner]);
  const status = useSyncExternalStore(
    library?.state.subscribe ?? subscribeEmpty, library?.state.getState ?? emptySnapshot, emptySnapshot,
  );
  const sequence = useRef(0);
  const cancelOpen = useCallback(() => { sequence.current++; }, []);
  const { bindLibrary, activePlan } = workspace;
  useLayoutEffect(() => {
    if (!library) return;
    const stop = library.start();
    const detach = bindLibrary(library);
    return () => { cancelOpen(); detach(); stop(); };
  }, [library, bindLibrary, cancelOpen]);

  const catalog = useMemo(() => library?.catalog(workspace.catalog, status) ?? workspace.catalog,
    [workspace.catalog, library, status]);

  async function load(id: string) {
    const request = ++sequence.current;
    if (activePlan && !workspace.flushDraft(activePlan.id)) return false;
    if (!library?.isAccountRoute(id)) return workspace.loadPlan(id);
    try {
      const item = await library.open(id);
      return request === sequence.current && workspace.loadPlan(id, item);
    } catch {
      if (request === sequence.current) appToast.fail("未能打开路线，请检查网络后重试");
      return false;
    }
  }

  async function remove(id: string) {
    cancelOpen();
    try {
      if (library?.isAccountRoute(id)) {
        if (!workspace.flushDraft(id)) return;
        await library.remove(id);
        workspace.closeAccountPlan(id);
      } else workspace.deletePlan(id);
    } catch { appToast.fail("未能删除路线，请检查网络和路线版本后重试"); }
  }

  return { library, catalog, status, load, remove, cancelOpen };
}
