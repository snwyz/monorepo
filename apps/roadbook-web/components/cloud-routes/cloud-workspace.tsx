"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { RouteLegCache } from "@roadbook/map/web";
import { useAccountAccess } from "@/components/identity-access/account-entry";
import { cloudClient, type Preview, type Saved, type Summary } from "@/infrastructure/route-plan/cloud-routes";
import { CloudAdapters } from "@/hooks/use-cloud-trajectory";
import { CloudRouteEditor } from "./route-editor";
import styles from "./cloud.module.css";

export default function CloudWorkspace({ token }: { token: string | null }) {
  const { account } = useAccountAccess();
  const workspace = useMemo(() => ({ adapters: new Map(), cache: new RouteLegCache() }), [account?.id]);
  useEffect(() => () => workspace.cache.clear(), [workspace]);
  return <CloudAdapters.Provider value={workspace}><Workspace token={token} /></CloudAdapters.Provider>;
}

function Workspace({ token }: { token: string | null }) {
  const { account, showLogin } = useAccountAccess();
  const trigger = useRef<HTMLButtonElement>(null);
  const pendingFork = useRef(false);
  const [forking, setForking] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [copy, setCopy] = useState<{ owner: string; plan: Saved }>();
  const api = useMemo(() => cloudClient(account?.id, token), [account?.id, token]);
  useEffect(() => {
    if (token === null) return;
    let current = true;
    void cloudClient(undefined, token).preview().then(p => { if (current) setPreview(p); })
      .catch(e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [token]);
  async function fork() {
    if (!account || !preview || forking) return;
    pendingFork.current = false;
    setForking(true);
    setError("");
    try {
      const result = await api.fork();
      setCopy({ owner: account.id, plan: { id: result.id, content: preview.content, version: result.version } });
      window.history.replaceState(null, "", "/?cloud=1");
    } catch (e) { setError(e instanceof Error ? e.message : "保存失败，请重试"); }
    finally { setForking(false); }
  }
  useEffect(() => {
    if (pendingFork.current && account) void fork();
  }, [account]); // 登录成功后继续本次明确发起的保存。
  const login = <button ref={trigger} className={styles.primary} onClick={() => {
    pendingFork.current = Boolean(preview?.allowFork);
    showLogin(trigger, () => { pendingFork.current = false; });
  }}>{preview ? "登录并保存到我的路线" : "登录查看云端路线"}</button>;
  if (token !== null && !copy && preview) return (
    <CloudRouteEditor initial={{ id: "preview", version: preview.version, content: preview.content }} readOnly shareToken={token} api={api}>
      {preview.allowFork ? account
        ? <button className={styles.primary} disabled={forking} onClick={fork}>{forking ? "正在保存…" : "保存到我的路线"}</button>
        : login : <p>作者仅开放了查看权限</p>}
      {error && <p role="alert">{error}</p>}
    </CloudRouteEditor>
  );
  if (token !== null && !copy || !account) return <main className={styles.landing}>
    <section><a href="/">返回地图</a><h1>{token !== null && !copy ? "分享路线" : "云端路线"}</h1>
      {token !== null && !copy ? <p role="status">{error || "正在读取分享路线…"}</p> : login}
    </section></main>;
  return <Library key={account.id} api={api} initial={copy?.owner === account.id ? copy.plan : undefined} />;
}

function Library({ api, initial }: { api: ReturnType<typeof cloudClient>; initial?: Saved }) {
  const [active, setActive] = useState(initial);
  const [plans, setPlans] = useState<Summary[]>([]);
  const [before, setBefore] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (active) return;
    let current = true;
    setBusy(true);
    setError("");
    void api.list().then(data => {
      if (current) { setPlans(data.plans); setBefore(data.before); }
    }).catch(e => { if (current) setError(e.message); }).finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [active, api, reload]);
  async function load(id?: string) {
    setBusy(true); setError("");
    try {
      if (id) setActive(await api.open(id));
      else {
        const data = await api.list(before ?? "");
        setPlans(old => [...old, ...data.plans]); setBefore(data.before);
      }
    } catch (e) { setError(e instanceof Error ? e.message : "读取失败"); }
    finally { setBusy(false); }
  }
  if (active) return <CloudRouteEditor key={active.id + ":" + active.version} initial={active} api={api}
    onClose={() => { setPlans([]); setActive(undefined); }} onOpen={setActive} />;
  return <main className={styles.landing}><section>
    <a href="/">返回本机地图</a><h1>云端路线</h1>
    <button className={styles.primary} onClick={() => setActive({ id: crypto.randomUUID(), version: 0,
      content: { name: "未命名路线", strategy: "highway", controlPoints: [], scope: "one-way", provider: "amap" } })}>＋ 新建云端路线</button>
    {error && <p role="alert">{error} <button onClick={() => setReload(n => n + 1)}>重试</button></p>}
    {plans.map(p => <button key={p.id} className={styles.row} disabled={busy} onClick={() => load(p.id)}>
      <strong>{p.name}</strong><small>版本 {p.version} · {new Date(p.updatedAt).toLocaleString("zh-CN")}</small>
    </button>)}
    {busy ? <p role="status">正在读取…</p> : before ? <button onClick={() => load()}>查看更多</button>
      : !plans.length && !error && <p>这里会显示你主动保存的云端路线。本机草稿仍保存在原浏览器。</p>}
  </section></main>;
}
