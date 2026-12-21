"use client";

import { lazy, Suspense, useRef, useState } from "react";
import { Share2 } from "lucide-react";
import { useAccountAccess } from "@/components/identity-access/account-entry";
import type { AccountRouteLibrary } from "@/application/route-plan/account-route-library";
import type { useRoutePlanningWorkspace } from "@/hooks/use-route-planning-workspace";
import type { RouteAction } from "./local-route-actions";

const RouteShareDialog = lazy(() => import("./route-share-dialog"));
const LocalRouteActions = lazy(() => import("./local-route-actions"));

export function useRoutePublication(
  workspace: ReturnType<typeof useRoutePlanningWorkspace>,
  library: AccountRouteLibrary | undefined,
  revealRoute: () => void,
) {
  const { account, showLogin } = useAccountAccess();
  const [action, setAction] = useState<{ kind: RouteAction | "share"; owner?: string; id: string; revision: number; resumeCopy?: boolean }>();
  const shareSource = useRef<HTMLButtonElement>(null);
  const current = workspace.activePlan;
  const issue = current && library?.issue(current.id);
  function requestAction(kind: RouteAction | "share") {
    if (!current || !workspace.flushDraft(current.id)) return;
    if (account || kind === "share") {
      setAction({ kind, id: current.id, revision: current.revision, owner: account?.id });
    }
  }
  function loginToCopy() {
    if (!current || !workspace.flushDraft(current.id)) return;
    const { id, revision } = current;
    setAction(undefined);
    showLogin(shareSource, undefined, {
      notice: "登录后将复制这条路线的分享链接。获得链接的人可查看地点和地址，登录后可保存。",
      resume: owner => setAction({ kind: "share", owner, id, revision, resumeCopy: true }),
    });
  }
  // 登录会为当前游客路线生成账号副本，分享续办仍须匹配原稿和修订。
  const visibleAction = current && action && action.owner === account?.id && action.revision === current.revision
    && (action.id === current.id || action.id === library?.sourceId(current.id)) ? action : undefined;
  const closeAction = () => { setAction(undefined); };
  if (action && !visibleAction) setAction(undefined);
  const sharing = visibleAction?.kind === "share";
  const panelOpen = Boolean(visibleAction && !sharing);
  const shareButton = current && current.controlPoints.length >= 2 ? (
    <button className="route-header-share" type="button" aria-label="分享" aria-haspopup="dialog" aria-expanded={sharing}
      title="分享路线，获得链接的人可以查看地点和地址并保存路线"
      onClick={event => { shareSource.current = event.currentTarget; requestAction("share"); }}>
      <Share2 size={18} aria-hidden />
    </button>
  ) : null;
  const dialog = current && visibleAction && (!account || library?.owns(current.id)) && (
    <Suspense fallback={null}>
      {visibleAction.kind === "share" ? (
        <RouteShareDialog key={current.id + ":" + visibleAction.owner}
          plan={current} provider={workspace.mapProvider} includeReturn={workspace.wantsReturn}
          route={workspace.routeContext?.route ?? null}
          onRetry={workspace.routeStatus === "failed" || workspace.routeStatus === "cancelled" ? workspace.retryRouteCalculation : undefined}
          library={account ? library : undefined} resumeCopy={visibleAction.resumeCopy}
          onLogin={loginToCopy} onClose={closeAction} />
      ) : library && (
        <LocalRouteActions key={library.owner + ":" + current.id + ":" + visibleAction.kind}
          plan={current} provider={workspace.mapProvider} includeReturn={workspace.wantsReturn}
          library={library} action={visibleAction.kind}
          onClose={closeAction} onRestore={saved => {
            const restored = library.accept(current.id, saved);
            workspace.loadPlan(current.id, restored);
            closeAction();
            revealRoute();
          }} />
      )}
    </Suspense>
  );
  const issueButton = issue && <button type="button" className="route-sync-issue" onClick={() => requestAction("retry")}>
    {issue === "conflict" ? "云端版本已变化 · 处理" : "同步失败 · 重试"}
  </button>;
  return {
    shareButton, dialog, panelOpen, sharing, issueButton, closeAction,
    onHistory: current && library?.bound(current.id) ? () => requestAction("history") : undefined,
  };
}
