"use client";
import { useEffect, useRef } from "react";
import type { Account } from "@/domain/identity-access/model";
import { useEmailLogin } from "@/hooks/use-email-login";
import { EmailLoginPanel } from "./email-login-panel";
import { GoogleLoginControl } from "./google-login-control";
import styles from "./account-entry.module.css";

export function AccountLoginDialog({ onClose, onAuthenticated }: { onClose: () => void; onAuthenticated: (account: Account) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const login = useEmailLogin(onAuthenticated);
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement as HTMLElement | null;
    element?.showModal();
    element?.querySelector<HTMLInputElement>('input[type="email"]')?.focus();
    return () => { element?.close(); trigger?.focus(); };
  }, []);
  return <dialog ref={dialog} className={styles.dialog} aria-label="登录 Roadbook" onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <EmailLoginPanel presentation="responsive" state={login.state} errorMessage={login.error}
      onEmailChange={login.setEmail} onCodeChange={login.setCode} onSendCode={login.sendCode} onVerifyCode={login.verifyCode} onEditEmail={login.editEmail} onClose={onClose}
      emailDisabled={login.context?.emailEnabled === false}
      googleControl={<GoogleLoginControl context={login.context} onCredential={login.googleLogin} unavailable={!login.context && Boolean(login.error)} />}
      footer={<details className={styles.privacy}><summary>登录与隐私说明</summary><p>邮箱仅用于身份验证与账号服务，验证码通过阿里云邮件推送发送。Google 登录由 Google 验证身份。本网站使用安全 Cookie 保持登录，路线仍保存在当前浏览器。</p></details>}
    />
  </dialog>;
}
