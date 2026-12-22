"use client";

import { ActionContent } from "@/components/ui/mobius-loader";
import { BookmarkPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAccountAccess } from "@/components/identity-access/account-entry";
import { openRouteWorkspace, type useSharedRoute } from "./route-editor";
import { RouteShareCard } from "./route-share-card";
import styles from "./route-share.module.css";

function remainingSeconds(retryAt: number) {
  return Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
}

function ShareRetry({ retryAt = 0, retry }: { retryAt?: number; retry: () => void }) {
  const [seconds, setSeconds] = useState(() => remainingSeconds(retryAt));
  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds(remainingSeconds(retryAt)), Math.min(1000, retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [seconds, retryAt]);
  return (
    <button type="button" className={styles.retry} disabled={seconds > 0} onClick={retry}>
      {seconds ? `${seconds} 秒后可重试` : "重试"}
    </button>
  );
}

export default function SharedRoutePanel({ access }: { access: ReturnType<typeof useSharedRoute> }) {
  const { account, showLogin, checking } = useAccountAccess();
  const trigger = useRef<HTMLButtonElement>(null);
  const { preview, plan, geometry } = access;
  const pendingSave = useRef<{ owner: string; token: string | null } | null>(null);
  // 仅本次点击保存触发的登录可以续办，普通会话刷新不会创建路线。
  useEffect(() => {
    const saveRequest = pendingSave.current;
    if (!saveRequest) return;
    if (saveRequest.owner !== account?.id || saveRequest.token !== access.token || access.error) {
      pendingSave.current = null;
    } else if (preview) {
      pendingSave.current = null;
      if (preview.allowFork) void access.fork();
    }
  }, [account?.id, access, preview]);

  function saveRoute() {
    if (account) return void access.fork();
    showLogin(trigger, undefined, {
      notice: "登录后将这条路线保存到「我的路线」，你可以自由编辑和分享。",
      resume: owner => { pendingSave.current = { owner, token: access.token }; },
    });
  }
  return (
    <RouteShareCard plan={plan ?? undefined} route={geometry.route} sharerAlias={preview?.sharerAlias}
      failed={!plan && Boolean(access.error)} closeLabel={!access.retry ? "关闭分享" : "返回地图"}
      partialLegs={geometry.partialLegs} unavailable={geometry.unavailable}
      round={preview?.content.scope === "round-trip"} onClose={() => openRouteWorkspace()}
      onRetry={geometry.error ? geometry.retry : undefined}>
      {plan && preview ? <>
        {preview.allowFork ? (
          <button className={styles.save} ref={trigger} disabled={checking || access.busy} onClick={saveRoute}
            aria-busy={access.busy} aria-label={access.busy ? "正在保存路线" : undefined}>
            <ActionContent pending={access.busy}><BookmarkPlus size={18} aria-hidden="true" />保存到我的路线</ActionContent>
          </button>
        ) : <p className={styles.feedback}>此链接仅供查看</p>}
        {access.error && <p className={styles.feedback} role="alert">{access.error}</p>}
      </> : access.error && (
        <div className={styles.failure}>
          <p role="alert">{access.error}</p>
          {access.retry ? <ShareRetry retry={access.retry} retryAt={access.retryAt} /> : <>
            <p>请确认链接是否完整，或请分享者重新分享。</p>
            <button type="button" className={styles.retry} onClick={() => openRouteWorkspace()}>返回地图</button>
          </>}
        </div>
      )}
    </RouteShareCard>
  );
}
