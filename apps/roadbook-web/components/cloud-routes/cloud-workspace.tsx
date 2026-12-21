"use client";

import { BookmarkPlus } from "lucide-react";
import { useEffect, useRef } from "react";
import { useAccountAccess } from "@/components/identity-access/account-entry";
import { openRouteWorkspace, type useSharedRoute } from "./route-editor";
import { RouteShareCard } from "./route-share-card";
import styles from "./route-share.module.css";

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
      round={preview?.content.scope === "round-trip"} onClose={() => openRouteWorkspace()}
      onRetry={geometry.error ? geometry.retry : undefined}>
      {plan && preview ? <>
        {preview.allowFork ? (
          <button className={styles.save} ref={trigger} disabled={checking || access.busy} onClick={saveRoute}>
            <BookmarkPlus size={18} aria-hidden="true" />
            {access.busy ? "正在保存…" : "保存到我的路线"}
          </button>
        ) : <p className={styles.feedback}>此链接仅供查看</p>}
        {access.error && <p className={styles.feedback} role="alert">{access.error}</p>}
      </> : <>
        <p role="status">{access.error || "正在加载路线…"}</p>
        {access.error && <button className={styles.retry} onClick={access.retry}>重试</button>}
      </>}
    </RouteShareCard>
  );
}
