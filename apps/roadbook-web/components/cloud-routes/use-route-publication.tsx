"use client";

import { lazy, Suspense, useRef, useState } from "react";
import { Share2 } from "lucide-react";
import { useAccountAccess } from "@/components/identity-access/account-entry";
import type { AccountRouteLibrary } from "@/application/route-plan/account-route-library";
import type { useRoutePlanningWorkspace } from "@/hooks/use-route-planning-workspace";
import type { RouteAction } from "./local-route-actions";

const LocalRouteActions = lazy(() => import("./local-route-actions"));

export function useRoutePublication(
  workspace: ReturnType<typeof useRoutePlanningWorkspace>,
  library: AccountRouteLibrary | undefined,
  revealRoute: () => void,
) {
  const { account, showLogin } = useAccountAccess();
  const [action, setAction] = useState<{ kind: RouteAction; owner: string; id: string; consent: boolean }>();
  const [dismissed, setDismissed] = useState<string>();
  const shareSource = useRef<HTMLButtonElement>(null);
  const current = workspace.activePlan;
  const consentKey = account && current ? account.id + ":" + current.id : undefined;
  const needsConsent = Boolean(current && library && !library.owns(current.id));
  const issue = current && library?.issue(current.id);
  function requestAction(kind: RouteAction) {
    if (!current || !workspace.flushDraft(current.id)) return;
    const id = current.id;
    if (account) setAction({ kind, id, owner: account.id, consent: needsConsent });
    else if (kind === "share") showLogin(shareSource, undefined, {
      notice: "登录后仅将当前路线加入账号并开启自动同步，再确认分享权限。",
      resume: owner => setAction({ kind, owner, id, consent: false }),
    });
  }
  const visibleAction = current && account && action?.owner === account.id && action.id === current.id ? action
    : needsConsent && current?.controlPoints.length && dismissed !== consentKey
      ? { kind: "sync" as const, consent: true } : undefined;
  const closeAction = () => { setDismissed(consentKey); setAction(undefined); };
  if (action && (action.owner !== account?.id || action.id !== current?.id)) setAction(undefined);
  const shareButton = current ? (
    <button className="route-header-share" type="button" aria-label="分享" disabled={current.controlPoints.length < 2}
      title={current.controlPoints.length < 2 ? "至少添加两个地点才能分享" : "分享路线"}
      onClick={event => { shareSource.current = event.currentTarget; requestAction("share"); }}>
      <Share2 size={18} aria-hidden />
    </button>
  ) : null;
  const dialog = library && current && visibleAction && (
    <Suspense fallback={null}>
      <LocalRouteActions key={library.owner + ":" + current.id + ":" + visibleAction.kind}
        plan={current} provider={workspace.mapProvider} includeReturn={workspace.wantsReturn}
        library={library} action={visibleAction.kind} consent={visibleAction.consent}
        onClose={closeAction} onAdopt={() => {
          if (!workspace.flushDraft(current.id)) throw new Error("请先重试本机暂存");
          const item = library.adopt(current, workspace.mapProvider, workspace.wantsReturn);
          if (!workspace.loadPlan(item.plan.id, item)) throw new Error("暂时无法切换路线");
          if (visibleAction.kind === "share") {
            setAction({ owner: library.owner, kind: "share", id: item.plan.id, consent: false });
          } else closeAction();
        }} onRestore={saved => {
          const restored = library.accept(current.id, saved);
          workspace.loadPlan(current.id, restored);
          closeAction();
          revealRoute();
        }} />
    </Suspense>
  );
  const issueButton = issue && <button type="button" className="route-sync-issue" onClick={() => requestAction("retry")}>
    {issue === "conflict" ? "云端版本已变化 · 处理" : "同步失败 · 重试"}
  </button>;
  return {
    shareButton, dialog, issueButton,
    onSync: needsConsent && current?.controlPoints.length ? () => requestAction("sync") : undefined,
    onHistory: current && library?.bound(current.id) ? () => requestAction("history") : undefined,
  };
}
