"use client";

import { ActionContent } from "@/components/ui/mobius-loader";
import { NativeDialog } from "@/components/ui/native-dialog";
import { Link2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DrivingRoute, WebMapProvider } from "@roadbook/map/web";
import type { AccountRouteLibrary } from "@/application/route-plan/account-route-library";
import type { RoutePlan } from "@/domain/route-planning/model";
import { publicationName } from "@/infrastructure/route-plan/local-route-publication";
import { routeShareLink } from "@/infrastructure/route-plan/route-share-link";
import { appToast } from "@/components/ui/toast-store";
import { RouteShareCard } from "./route-share-card";
import { copyShareLink } from "./share-route-link";
import styles from "./route-share.module.css";

interface Props {
  plan: RoutePlan;
  route: DrivingRoute | null;
  onRetry?: () => void;
  provider: WebMapProvider;
  includeReturn: boolean;
  library?: AccountRouteLibrary;
  resumeCopy?: boolean;
  onLogin: () => void;
  onClose: () => void;
}

// 与分享详情的公开署名保持一致，预览不用提前创建公开链接。
async function previewAlias(owner: string) {
  const data = new TextEncoder().encode("roadbook:sharer:v1:" + owner);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return "旅行者 " + Array.from(new Uint8Array(digest, 0, 3), b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

export default function RouteShareDialog({ plan, route, onRetry, provider, includeReturn, library, resumeCopy, onLogin, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const [copying, setCopying] = useState(false);
  const [manualUrl, setManualUrl] = useState("");
  const [error, setError] = useState("");
  const [alias, setAlias] = useState("旅行者");
  const conflict = library?.issue(plan.id) === "conflict";
  const name = publicationName(plan);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    if (!library || !crypto.subtle) return;
    let active = true;
    void previewAlias(library.owner).catch(() => "旅行者").then(value => { if (active) setAlias(value); });
    return () => { active = false; };
  }, [library]);

  async function generateLink(account: AccountRouteLibrary) {
    const saved = await account.publish(plan, provider, includeReturn, conflict);
    const current = () => dialog.current?.open && account.isCurrent(plan.id, saved);
    if (!current()) throw new Error("路线已变化，请重新分享");
    const link = await account.api.share(saved.id, saved.version);
    if (!current()) throw new Error("路线已变化，请重新分享");
    return routeShareLink(location.origin, link.token);
  }

  async function copy() {
    if (busy.current) return;
    if (!library) return onLogin();
    busy.current = true;
    setCopying(true);
    setError("");
    try {
      const manual = await copyShareLink(manualUrl ? Promise.resolve(manualUrl) : generateLink(library));
      if (!dialog.current?.open) return;
      if (manual) {
        setManualUrl(manual);
      } else {
        onClose();
        appToast.success("链接已复制，分享给朋友吧");
      }
    } catch (e) {
      if (dialog.current?.open) setError(e instanceof Error ? e.message : "分享失败，请重试");
    } finally {
      busy.current = false;
      if (dialog.current?.open) setCopying(false);
    }
  }

  const resume = useRef(resumeCopy && !conflict ? copy : null);
  useEffect(() => {
    const pending = resume.current;
    resume.current = null;
    void pending?.();
  }, []);

  return (
    <NativeDialog ref={dialog} className={styles.dialog} aria-label="分享路线" data-sheet-gesture-ignore
      onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
      }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <RouteShareCard plan={{ ...plan, name }} route={route} onRetry={onRetry} round={includeReturn}
        sharerAlias={alias} onClose={onClose} closeLabel="关闭分享弹窗">
        {conflict && <p className={styles.feedback}>云端版本已变化，另存为新路线后可复制链接，不会覆盖其他设备的修改。</p>}
        <button type="button" className={styles.save} disabled={copying} onClick={copy}
          aria-busy={copying} aria-label={copying ? "正在复制…" : undefined}>
          <ActionContent pending={copying}>
            <Link2 size={18} aria-hidden="true" />{conflict ? "另存并复制链接" : "复制链接"}
          </ActionContent>
        </button>
        {manualUrl && <>
          <p className={styles.feedback} role="status">浏览器未能写入剪贴板，请选中链接手动复制。</p>
          <input className={styles.shareUrl} aria-label="分享链接" readOnly value={manualUrl}
            onFocus={event => event.currentTarget.select()} onClick={event => event.currentTarget.select()} />
        </>}
        {error && <p className={styles.feedback} role="alert">{error}</p>}
      </RouteShareCard>
    </NativeDialog>
  );
}
