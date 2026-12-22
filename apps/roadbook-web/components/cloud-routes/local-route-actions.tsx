"use client";

import { MobiusLoader } from "@/components/ui/mobius-loader";
import { useEffect, useRef, useState } from "react";
import type { WebMapProvider } from "@roadbook/map/web";
import type { RoutePlan } from "@/domain/route-planning/model";
import type { AccountRouteLibrary } from "@/application/route-plan/account-route-library";
import type { Saved } from "@/infrastructure/route-plan/cloud-routes";
import { VersionActions } from "./version-actions";
import styles from "./cloud.module.css";

export type RouteAction = "history" | "retry";

interface Props {
  plan: RoutePlan;
  provider: WebMapProvider;
  includeReturn: boolean;
  library: AccountRouteLibrary;
  action: RouteAction;
  onClose: () => void;
  onRestore: (saved: Saved) => void;
}

export default function LocalRouteActions({ plan, provider, includeReturn, library, action, onClose, onRestore }: Props) {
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
    catch (e) {
      if (mounted.current) {
        setError(e instanceof Error ? e.message : "操作失败，请重试");
      }
    }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }

  function publish(copy = false) {
    void run(async () => {
      const result = await library.publish(plan, provider, includeReturn, copy);
      if (!mounted.current) return;
      if (action === "history") return setSaved(result);
      onClose();
    });
  }

  const panel = useRef<HTMLElement>(null);
  const canClose = !busy || (!saved && !conflict);
  // 任务始终绑定发起操作时的账号与路线，重复挂载复用同一在途请求。
  const initial = useRef(() => { if (!conflict) publish(); });
  useEffect(() => {
    mounted.current = true;
    initial.current();
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => { panel.current?.focus({ preventScroll: true }); }, []);
  return <section ref={panel} className={styles.publication} tabIndex={-1} role="dialog" aria-labelledby="route-action-title"
    onKeyDown={event => { if (event.key === "Escape" && canClose) { event.stopPropagation(); onClose(); } }}>
      <h2 id="route-action-title">
        {conflict ? "云端版本已变化" : error ? "同步失败" : action === "history" ? "路线历史" : "重新同步"}
      </h2>
      {!saved && !conflict && !error && <div className="workspace-section-loading" role="status"
        aria-label={action === "history" ? "正在加载路线历史" : "正在重新同步"}><MobiusLoader size="lg" /></div>}
      {conflict && <p>本机修改已保留。可另存为新路线，不覆盖其他设备的修改。</p>}
      {error && !conflict && <p>本机编辑已保留。</p>}
      {saved && action === "history" ? (
        <div className={styles.panel}><fieldset disabled={busy}>
          <VersionActions saved={saved} api={library.api} run={run}
            onOpen={next => { if (mounted.current) onRestore(next); }} />
        </fieldset></div>
      ) : (error || conflict) && <button type="button" disabled={busy} className={styles.retry}
        onClick={() => publish(conflict)}>{conflict ? "另存为新路线" : "重试同步"}</button>}
      {error && !conflict && <p role="alert">{error}</p>}
      <button type="button" disabled={!canClose} onClick={onClose}>关闭</button>
  </section>;
}
