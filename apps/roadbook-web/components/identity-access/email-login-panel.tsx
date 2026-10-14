"use client";

import Image from "next/image";
import { ArrowLeft, LoaderCircle, LockKeyhole, Mail, X } from "lucide-react";
import { useEffect, useId, useRef, type PointerEvent, type ReactNode } from "react";
import type { LoginPanelState } from "@/domain/identity-access/login-panel-state";
import styles from "./login-panel.module.css";
import emailStyles from "./email-login.module.css";

interface EmailLoginPanelProps {
  presentation: "dialog" | "drawer" | "responsive";
  errorMessage?: string;
  googleControl: ReactNode;
  footer: ReactNode;
  emailDisabled?: boolean;
  state: LoginPanelState;
  onEmailChange: (value: string) => void;
  onCodeChange: (value: string) => void;
  onSendCode: () => void;
  onVerifyCode: () => void;
  onEditEmail: () => void;
  onClose: () => void;
}

const issueCopy = {
  "invalid-email": "请输入完整的邮箱地址。",
  "invalid-code": "验证码不正确，请检查后再试。",
  expired: "验证码已过期，请重新获取。",
  "send-failed": "暂时无法发送，请稍后重试。",
  "attempt-limit": "尝试次数过多，请重新获取验证码。",
};

export function EmailLoginPanel({ presentation, state, onEmailChange, onCodeChange, onSendCode, onVerifyCode, onEditEmail, onClose, errorMessage, googleControl, footer, emailDisabled = false }: EmailLoginPanelProps) {
  const id = useId();
  const codeInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const focusAfterSending = useRef(false);
  const drag = useRef<{ startY: number; offset: number } | null>(null);
  const codeScreen = state.phase === "code" || state.phase === "verifying" || (state.phase === "sending" && state.expiresAt > 0);
  const busy = state.phase === "sending" || state.phase === "verifying" || state.phase === "google";
  const secondsUntilResend = Math.max(0, Math.ceil((state.resendAt - state.now) / 1000));
  const isCodeBlocked = state.issue === "expired" || state.issue === "attempt-limit";
  const error = errorMessage || (state.issue ? issueCopy[state.issue] : "");
  const title = state.phase === "google" ? "正在登录" : codeScreen ? "查看你的邮箱" : "登录";

  useEffect(() => {
    if (state.phase === "code" && focusAfterSending.current) {
      codeInput.current?.focus();
      focusAfterSending.current = false;
    }
  }, [state.phase]);

  const sendCode = () => {
    focusAfterSending.current = true;
    onSendCode();
  };
  const startDrag = (event: PointerEvent<HTMLElement>) => {
    if ((presentation !== "drawer" && !(presentation === "responsive" && window.matchMedia("(max-width: 760px)").matches)) || event.button !== 0 || (event.target instanceof Element && event.target.closest("button, a, input, label, form"))) return;
    drag.current = { startY: event.clientY, offset: 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.dataset.dragging = "true";
  };
  const finishDrag = (event: PointerEvent<HTMLElement>, cancelled: boolean) => {
    const close = !cancelled && (drag.current?.offset ?? 0) > 90;
    drag.current = null;
    delete event.currentTarget.dataset.dragging;
    event.currentTarget.style.removeProperty("--drawer-offset");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (close) onClose();
  };

  return (
    <section className={`${styles.loginPanel} ${emailStyles.emailPanel}`} data-glass="overlay" data-login-variant="email" data-presentation={presentation} data-login-state={state.phase} role={presentation === "responsive" ? undefined : "dialog"} aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}
      onPointerDown={startDrag}
      onPointerMove={(event) => { if (!drag.current) return; drag.current.offset = Math.max(0, event.clientY - drag.current.startY); event.currentTarget.style.setProperty("--drawer-offset", `${drag.current.offset}px`); }}
      onPointerUp={(event) => finishDrag(event, false)} onPointerCancel={(event) => finishDrag(event, true)}>
      <span className={styles.sheetHandle} aria-hidden="true" />
      <div className={styles.panelTopline}><button type="button" className={styles.closeButton} aria-label="关闭登录" onClick={onClose}><X /></button></div>
      <div className={styles.panelHeading}>
        <h2 id={`${id}-title`}>{title}</h2>
        <p id={`${id}-description`}>{state.phase === "google" ? "正在连接你的 Google 账号。" : codeScreen ? "输入邮件中的 6 位验证码。" : "用熟悉的方式，继续你的旅程。"}</p>
      </div>

      <div className={emailStyles.content} aria-busy={busy}>
        {state.phase === "google" ? <div className={emailStyles.result}>
          <span className={emailStyles.googleConnecting}><Image src="/identity/google-g.png" alt="" width={200} height={204} unoptimized /><LoaderCircle className={styles.spinner} /></span>
          <p role="status">即将返回你的旅程</p>
        </div> : codeScreen ? <form className={emailStyles.codeForm} noValidate onSubmit={(event) => { event.preventDefault(); onVerifyCode(); }}>
          <div className={emailStyles.recipient}><span aria-hidden="true"><Mail /></span><p>登录邮箱<strong title={state.email}>{state.email}</strong></p></div>
          <label className={emailStyles.codeLabel} htmlFor={`${id}-code`}>邮箱验证码</label>
          <input ref={codeInput} className={emailStyles.codeInput} id={`${id}-code`} name="code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={state.code} placeholder="000000" disabled={busy || isCodeBlocked} aria-invalid={Boolean(state.issue)} aria-describedby={`${id}-feedback`} onChange={(event) => onCodeChange(event.target.value)} />
          <div className={emailStyles.feedback} id={`${id}-feedback`} data-error={Boolean(error)}>{error ? <span role="alert">{error}</span> : <span>验证码 5 分钟内有效</span>}</div>
          <button className={styles.primaryButton} type="submit" disabled={busy || state.code.length !== 6 || isCodeBlocked}>{state.phase === "verifying" ? <><LoaderCircle className={styles.spinner} />正在验证</> : "登录"}</button>
          <div className={emailStyles.codeActions}>
            <button type="button" disabled={busy} onClick={() => { onEditEmail(); requestAnimationFrame(() => emailInput.current?.focus()); }}><ArrowLeft />更换邮箱</button>
            <button type="button" disabled={busy || secondsUntilResend > 0} onClick={sendCode}>{state.phase === "sending" ? "正在发送…" : secondsUntilResend > 0 ? `${secondsUntilResend} 秒后重发` : "重新发送"}</button>
          </div>
        </form> : <div className={emailStyles.entry}>
          {googleControl}
          <div className={emailStyles.separator}><span />或使用邮箱<span /></div>
          <form className={emailStyles.emailForm} noValidate onSubmit={(event) => { event.preventDefault(); sendCode(); }}>
            <label htmlFor={`${id}-email`}>邮箱地址</label>
            <input ref={emailInput} id={`${id}-email`} name="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} value={state.email} placeholder="you@example.com" disabled={busy} aria-invalid={state.issue === "invalid-email"} aria-describedby={`${id}-feedback`} onChange={(event) => onEmailChange(event.target.value)} />
            <div className={emailStyles.feedback} id={`${id}-feedback`} data-error={Boolean(error)}>{error ? <span role="alert">{error}</span> : <span>无需密码，使用验证码登录</span>}</div>
            <button type="submit" className={styles.primaryButton} disabled={busy || emailDisabled}>{state.phase === "sending" ? <><LoaderCircle className={styles.spinner} />正在发送</> : "获取验证码"}</button>
          </form>
        </div>}
      </div>

      <div className={styles.panelFooter}>
        <span className={styles.securityNote}><LockKeyhole />首次登录将自动创建账号</span>
        {footer}
      </div>
    </section>
  );
}
