"use client";
import { useEffect, useRef } from "react";
import type { Account } from "@/domain/identity-access/model";
import { useEmailLogin } from "@/hooks/use-email-login";
import { EmailLoginPanel } from "./email-login-panel";
import { GoogleLoginControl } from "./google-login-control";
import styles from "./account-entry.module.css";

export function AccountLoginDialog({ onClose, onAuthenticated, notice }: { notice?: string; onClose: () => void; onAuthenticated: (account: Account) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const login = useEmailLogin(onAuthenticated);
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement as HTMLElement | null;
    element?.showModal();
    if (!window.matchMedia?.("(max-width: 760px)").matches) element?.querySelector<HTMLInputElement>('input[type="email"]')?.focus();
    const viewport = window.visualViewport;
    const fitKeyboard = () => {
      if (!viewport || !element) return;
      const bottom = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      element.style.setProperty("--keyboard-height", `${bottom}px`);
      element.style.setProperty("--visible-height", `${Math.max(0, viewport.height - 8)}px`);
      if (document.activeElement instanceof HTMLInputElement && element.contains(document.activeElement)) {
        document.activeElement.scrollIntoView({ block: "nearest" });
      }
    };
    fitKeyboard();
    viewport?.addEventListener("resize", fitKeyboard);
    viewport?.addEventListener("scroll", fitKeyboard);
    return () => {
      viewport?.removeEventListener("resize", fitKeyboard);
      viewport?.removeEventListener("scroll", fitKeyboard);
      element?.close();
      trigger?.focus();
    };
  }, []);
  return <dialog ref={dialog} className={styles.dialog} aria-label="登录 Roadbook" onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <EmailLoginPanel login={login} onClose={onClose} notice={notice}
      googleControl={<GoogleLoginControl context={login.context} onCredential={login.googleLogin} unavailable={!login.context && Boolean(login.error)} />}
      footer={<details className={styles.privacy}><summary>登录与隐私说明</summary><p>邮箱仅用于身份验证与账号服务，验证码通过阿里云邮件推送发送。Google 登录由 Google 验证身份。本网站使用安全 Cookie 保持登录，本机路线保留在当前浏览器。只有主动选择保存到云端或分享时，才会上传当前路线。</p></details>}
    />
  </dialog>;
}
