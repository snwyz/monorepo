"use client";

import { useEffect, useRef, useState } from "react";
import type { WebMapProvider } from "@roadbook/map/web";
import type { RoutePlan } from "@/domain/route-planning/model";
import type { AccountRouteLibrary } from "@/application/route-plan/account-route-library";
import type { Saved } from "@/infrastructure/route-plan/cloud-routes";
import { VersionActions } from "./version-actions";
import styles from "./cloud.module.css";

export type RouteAction = "share" | "history" | "sync" | "retry";

interface Props {
  plan: RoutePlan;
  provider: WebMapProvider;
  includeReturn: boolean;
  library: AccountRouteLibrary;
  action: RouteAction;
  consent: boolean;
  onClose: () => void;
  onAdopt: () => void;
  onRestore: (saved: Saved) => void;
}

export default function LocalRouteActions({ plan, provider, includeReturn, library, action, consent, onClose, onAdopt, onRestore }: Props) {
  const [confirm, setConfirm] = useState(consent);
  const [saved, setSaved] = useState<Saved>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const mounted = useRef(false);
  const conflict = library.issue(plan.id) === "conflict";

  async function run(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try { await task(); }
    catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : "操作失败，请重试"); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }

  function publish(copy = false) {
    setConfirm(false);
    void run(async () => {
      if (!library.owns(plan.id)) { onAdopt(); return; }
      const result = await library.publish(plan, provider, includeReturn, copy);
      if (!mounted.current) return;
      if (action === "sync" || action === "retry") onClose();
      else setSaved(result);
    });
  }

  const panel = useRef<HTMLElement>(null);
  // 任务始终绑定发起操作时的账号与路线，重复挂载复用同一在途请求。
  const initial = useRef(() => { if (!consent && !conflict) publish(); });
  useEffect(() => {
    mounted.current = true;
    panel.current?.focus({ preventScroll: true });
    initial.current();
    return () => { mounted.current = false; };
  }, []);

  return <section ref={panel} className={styles.publication} tabIndex={-1} role="dialog" aria-labelledby="route-action-title"
    onKeyDown={event => { if (event.key === "Escape" && !busy) { event.stopPropagation(); onClose(); } }}>
      <h2 id="route-action-title">{confirm ? "将这条路线加入账号？" : saved ? action === "history" ? "路线历史" : "分享路线"
        : conflict ? "云端版本已变化" : error ? "同步失败" : "正在同步路线…"}</h2>
      <p>
        {confirm ? "仅上传当前路线的地点、地址和规划设置。之后的编辑将自动同步，其他本机草稿不会上传。"
          : conflict ? "本机修改已保留。可另存为新路线，不覆盖其他设备的修改。"
          : saved ? "当前路线仅对你可见，已生成的分享链接仍指向原版本。" : "本机编辑会保留。"}
      </p>
      {confirm ? <button type="button" className={styles.retry} onClick={() => publish()}>
        {action === "share" ? "同步并继续分享" : "开启自动同步"}
      </button> : saved && (action === "share" || action === "history") ? (
        <div className={styles.panel}><fieldset disabled={busy}>
          <VersionActions isCurrent={() => library.isCurrent(plan.id, saved)} page={action} saved={saved} api={library.api} run={run}
            onOpen={next => { if (mounted.current) onRestore(next); }} />
        </fieldset></div>
      ) : (error || conflict) && <button type="button" disabled={busy} className={styles.retry}
        onClick={() => publish(conflict)}>{conflict ? "另存为新路线" : "重试同步"}</button>}
      {error && !conflict && <p role="alert">{error}</p>}
      <button type="button" disabled={busy} onClick={onClose}>{confirm ? "仅保留在本机" : "关闭"}</button>
  </section>;
}
