"use client";

import { useRef } from "react";
import { useAccountAccess } from "@/components/identity-access/account-entry";
import { openRouteWorkspace, type useSharedRoute } from "./route-editor";
import { RoutePoints } from "./cloud-route-points";
import styles from "./cloud.module.css";

export default function SharedRoutePanel({ access }: { access: ReturnType<typeof useSharedRoute> }) {
  const { account, showLogin, checking, error, refresh } = useAccountAccess();
  const trigger = useRef<HTMLButtonElement>(null);
  const { preview, plan, geometry } = access;
  return <section className={styles.panel} aria-label="分享路线">
    <fieldset>
      <button type="button" onClick={() => openRouteWorkspace()}>返回地图</button>
      {!account && !checking ? <>
        <h1>有人与你分享了一条路线</h1>
        <p>登录后查看，保存副本由你决定。</p>
        {error && <button onClick={refresh}>重新检查会话</button>}
        <button ref={trigger} className={styles.primary} onClick={() => showLogin(trigger, undefined, {
          notice: "登录后仅查看这条分享路线，不会自动保存。", resume: access.retry,
        })}>登录后查看</button>
      </> : plan && preview ? <>
        <small>只读分享 · V{preview.version}</small>
        <h1>{plan.name}</h1>
        {geometry.route && <p>{(geometry.route.distanceMeters / 1000).toFixed(1)} 公里 · 约 {geometry.route.durationMinutes} 分钟</p>}
        {geometry.error && <button onClick={geometry.retry}>路线计算失败，重试</button>}
        {preview.allowFork ? <button className={styles.primary} disabled={access.busy} onClick={access.fork}>
          {access.busy ? "正在保存…" : "保存到我的路线"}</button> : <p>作者仅开放了查看权限</p>}
        {access.error && <p role="alert">{access.error}</p>}
        <RoutePoints plan={plan} round={preview.content.scope === "round-trip"} route={geometry.route} />
      </> : <><p role="status">{access.error || "正在检查分享访问权限…"}</p>
        {access.error && <button onClick={access.retry}>重试</button>}</>}
    </fieldset>
  </section>;
}
