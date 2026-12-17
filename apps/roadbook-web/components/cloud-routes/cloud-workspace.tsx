"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RouteLegCache } from "@roadbook/map/web";
import { useAccountAccess } from "@/components/identity-access/account-entry";
import { cloudClient, type Preview } from "@/infrastructure/route-plan/cloud-routes";
import { CloudAdapters } from "@/hooks/use-cloud-trajectory";
import { SharedRoutePreview, openRouteWorkspace } from "./route-editor";
import styles from "./cloud.module.css";

export default function CloudWorkspace({ token }: { token: string | null }) {
  const { account } = useAccountAccess();
  const workspace = useMemo(() => ({ owner: account?.id, adapters: new Map(), cache: new RouteLegCache() }), [account?.id]);
  useEffect(() => () => workspace.cache.clear(), [workspace]);
  return <CloudAdapters.Provider value={workspace}><Workspace key={token} token={token} /></CloudAdapters.Provider>;
}

function Workspace({ token }: { token: string | null }) {
  const { account, showLogin } = useAccountAccess();
  const trigger = useRef<HTMLButtonElement>(null);
  const pendingFork = useRef(false);
  const [forking, setForking] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const api = useMemo(() => cloudClient(account?.id, token), [account?.id, token]);
  useEffect(() => {
    if (token === null) return;
    let current = true;
    void cloudClient(undefined, token).preview().then(p => { if (current) setPreview(p); })
      .catch(e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [token]);
  const fork = useCallback(async () => {
    if (!account || !preview || forking) return;
    pendingFork.current = false;
    setForking(true);
    setError("");
    try {
      const result = await api.fork();
      openRouteWorkspace(result.id);
    } catch (e) { setError(e instanceof Error ? e.message : "保存失败，请重试"); }
    finally { setForking(false); }
  }, [account, preview, forking, api]);
  useEffect(() => {
    if (pendingFork.current && account) void fork();
  }, [account, fork]); // 登录成功后继续本次明确发起的保存。
  const login = <button ref={trigger} className={styles.primary} onClick={() => {
    pendingFork.current = Boolean(preview?.allowFork);
    showLogin(trigger, () => { pendingFork.current = false; });
  }}>登录并保存到我的路线</button>;
  if (token !== null && preview) return (
    <SharedRoutePreview initial={{ id: "preview", version: preview.version, content: preview.content }} shareToken={token}>
      {preview.allowFork ? account
        ? <button className={styles.primary} disabled={forking} onClick={fork}>{forking ? "正在保存…" : "保存到我的路线"}</button>
        : login : <p>作者仅开放了查看权限</p>}
      {error && <p role="alert">{error}</p>}
    </SharedRoutePreview>
  );
  return <main className={styles.landing}>
    <section><button type="button" onClick={() => openRouteWorkspace()}>返回地图</button><h1>分享路线</h1>
      <p role="status">{error || "正在读取分享路线…"}</p>
    </section>
  </main>;
}
