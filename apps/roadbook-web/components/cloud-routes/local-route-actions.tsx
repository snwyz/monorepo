"use client";

import { useEffect, useRef, useState } from "react";
import { CloudUpload, Share2 } from "lucide-react";
import type { WebMapProvider } from "@roadbook/map/web";
import type { RoutePlan } from "@/domain/route-planning/model";
import type { Content, Saved } from "@/infrastructure/route-plan/cloud-routes";
import { createLocalPublication, publicationContent, PublicationConflict } from "@/infrastructure/route-plan/local-route-publication";
import { useAccountAccess } from "@/components/identity-access/account-entry";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { appToast } from "@/components/ui/toast-store";
import { VersionActions } from "./version-actions";
import styles from "./cloud.module.css";

type Publication = ReturnType<typeof createLocalPublication>;
type Intent = { action: "save" | "share"; content: Content };
type Dialog = { client: Publication } & (
  | { page: "saving" }
  | { page: "error"; intent: Intent; error: Error; asNew: boolean }
  | { page: "share"; saved: Saved }
);

export default function LocalRouteActions({ plan, provider, includeReturn }: {
  plan: RoutePlan; provider: WebMapProvider; includeReturn: boolean;
}) {
  const { account, showLogin } = useAccountAccess();
  const saveButton = useRef<HTMLButtonElement>(null);
  const shareButton = useRef<HTMLButtonElement>(null);
  const publisher = useRef<Publication | null>(null);
  const lock = useRef(false);
  const [dialog, setDialog] = useState<Dialog>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (publisher.current && publisher.current.owner !== account?.id) {
      publisher.current = null;
      setDialog(undefined);
      setError("");
    }
  }, [account?.id]);

  async function publish(owner: string, intent: Intent, asNew = false) {
    if (lock.current || !saveButton.current) return;
    lock.current = true;
    if (publisher.current?.owner !== owner) publisher.current = createLocalPublication(owner, plan.id);
    const client = publisher.current;
    setDialog({ client, page: "saving" });
    setError("");
    try {
      const saved = await client.save(intent.content, asNew);
      if (publisher.current !== client || !saveButton.current) return;
      if (intent.action === "share") setDialog({ client, page: "share", saved });
      else {
        setDialog(undefined);
        appToast.success("已保存到云端 · V" + saved.version, { description: "本机路线已保留，后续修改需再次保存到云端。" });
      }
    } catch (reason) {
      if (publisher.current === client) setDialog({ client, page: "error", intent, asNew,
        error: reason instanceof Error ? reason : new Error("保存失败，请重试") });
    } finally { lock.current = false; }
  }

  function start(action: Intent["action"]) {
    const intent = { action, content: publicationContent(plan, provider, includeReturn) };
    if (account) return void publish(account.id, intent);
    const share = action === "share";
    showLogin(share ? shareButton : saveButton, undefined, {
      notice: share ? "登录后将当前路线保存到云端，再确认分享权限。" : "登录后将当前路线保存到云端，本机路线会保留。",
      resume: owner => void publish(owner, intent),
    });
  }

  async function run(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try { await task(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "分享失败，请重试"); }
    finally { lock.current = false; setBusy(false); }
  }

  const visible = dialog && dialog.client.owner === account?.id ? dialog : undefined;
  return <>
    <div className={styles.localActions}>
      <button type="button" ref={saveButton} onClick={() => start("save")}>
        <CloudUpload size={16} aria-hidden />保存到云端
      </button>
      <button type="button" ref={shareButton} onClick={() => start("share")} disabled={plan.controlPoints.length < 2}
        title={plan.controlPoints.length < 2 ? "至少添加两个地点才能分享" : undefined}>
        <Share2 size={16} aria-hidden />分享
      </button>
    </div>
    {visible && <AlertDialog open onOpenChange={open => { if (!open && !lock.current) setDialog(undefined); }}>
      <AlertDialogContent className={styles.publication}>
        <AlertDialogTitle>{visible.page === "share" ? "已保存到云端" : visible.page === "saving" ? "正在保存到云端…" : "暂未保存到云端"}</AlertDialogTitle>
        <AlertDialogDescription>
          {visible.page === "error" ? visible.error.message : visible.page === "share" ? visible.saved.content.name : "仅保存当前路线，本机路线会保留。"}
        </AlertDialogDescription>
        {visible.page === "share" && <div className={styles.panel}>
          <fieldset disabled={busy}>
            <VersionActions page="share" saved={visible.saved} api={visible.client.api} run={run} onOpen={() => {}} />
            {error && <p role="alert">{error}</p>}
          </fieldset>
        </div>}
        {visible.page === "error" && <button type="button" className={styles.retry}
          onClick={() => void publish(visible.client.owner, visible.intent, visible.asNew || visible.error instanceof PublicationConflict)}>
          {visible.error instanceof PublicationConflict ? "另存为新路线" : "重试保存"}
        </button>}
        <AlertDialogCancel disabled={busy || visible.page === "saving"}>关闭</AlertDialogCancel>
      </AlertDialogContent>
    </AlertDialog>}
  </>;
}
