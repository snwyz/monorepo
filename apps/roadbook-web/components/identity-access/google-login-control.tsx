"use client";
import { MobiusLoader } from "@/components/ui/mobius-loader";
import { useEffect, useRef, useState } from "react";
import { loadGoogleIdentity } from "@/infrastructure/identity-access/google-browser-client";
import type { BrowserLoginContext } from "@/infrastructure/identity-access/auth-browser-client";
import styles from "./account-entry.module.css";

export function GoogleLoginControl({ context, onCredential, unavailable = false }: { context: BrowserLoginContext | null; onCredential: (credential: string) => void; unavailable?: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const callback = useRef(onCredential);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => { callback.current = onCredential; }, [onCredential]);
  useEffect(() => {
    if (!context?.googleClientId || !container.current) return;
    const host = container.current;
    let disposed = false;
    let cancel: (() => void) | undefined;
    let retry: number | undefined;
    const prepare = (canRetry: boolean) => loadGoogleIdentity().catch(() => {
      if (disposed) return;
      if (canRetry) {
        retry = window.setTimeout(() => { void prepare(false); }, 500);
      } else {
        setStatus("failed");
      }
    }).then(identity => {
      if (!identity || disposed) return;
      identity.initialize({ client_id: context.googleClientId!, nonce: context.nonce, auto_select: false, cancel_on_tap_outside: true, use_fedcm_for_prompt: true, callback: result => { if (!disposed) callback.current(result.credential); } });
      identity.renderButton(host, { type: "icon", theme: "outline", size: "large", shape: "circle", text: "signin_with", locale: "zh_CN" });
      setStatus("ready");
      // One Tap 不可用时，官方按钮仍然提供弹窗登录。
      cancel = () => identity.cancel();
      try { identity.prompt(); } catch { /* 浏览器禁用 One Tap 时保留官方按钮。 */ }
    }).catch(() => { if (!disposed) setStatus("failed"); });
    void prepare(true);
    return () => {
      disposed = true;
      window.clearTimeout(retry);
      cancel?.();
      host.replaceChildren();
    };
  }, [context?.googleClientId, context?.nonce]);
  const message = unavailable ? "Google 登录暂时不可用"
    : context && !context.googleClientId ? "Google 登录暂未启用"
    : status === "loading" ? <MobiusLoader size="sm" />
    : status === "failed" ? "Google 暂时无法连接。" : null;
  return <div className={styles.googleControl}>
    <div ref={container} className={styles.googleButton} />
    {message && <span role="status" aria-label={typeof message === "string" ? undefined : "正在准备 Google 登录"}>{message}</span>}
  </div>;
}
