"use client";

import { ActionContent } from "@/components/ui/mobius-loader";
import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import type { useEmailLogin } from "@/hooks/use-email-login";
import { EmailField } from "./email-field";
import { EmailCodeField } from "./email-code-field";
import styles from "./login-panel.module.css";

type Login = ReturnType<typeof useEmailLogin>;
interface Props {
  login: Omit<Login, "context" | "googleLogin">;
  googleControl: ReactNode;
  inSheet?: boolean;
  notice?: string;
  onClose: () => void;
}

export function EmailLoginPanel({ login, googleControl, inSheet, onClose, notice: intentNotice }: Props) {
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  const { state, pending, disabled, seconds, error, notice, change, submit, sendCode } = login;
  const { email, code, challenge } = state;
  const busy = pending !== null;
  const primaryBusy = pending === "submit" || pending === "google";
  useEffect(() => {
    if (panel.current?.closest("dialog:modal")) {
      panel.current.querySelector<HTMLInputElement>('input[name="email"]')?.focus({ preventScroll: true });
    }
  }, []);

  const lastChallenge = useRef(challenge?.challengeId);

  useEffect(() => {
    if (busy) return;
    if (!challenge || lastChallenge.current === challenge.challengeId) return;
    lastChallenge.current = challenge.challengeId;
    const field = panel.current?.querySelector<HTMLInputElement>('input[name="email-code"]');
    field?.focus({ preventScroll: true });
    field?.scrollIntoView?.({ block: "nearest" });
  }, [busy, challenge]);

  return <section ref={panel} className={styles.loginPanel} data-glass={inSheet ? undefined : "overlay"}
    aria-labelledby={id}>
    <button type="button" className={styles.close} aria-label="关闭登录" onClick={onClose}><X aria-hidden /></button>
    <header className={styles.heading}>
      <h2 id={id}>登录</h2>
      {intentNotice && <p>{intentNotice}</p>}
    </header>
    <form method="post" noValidate onSubmit={event => { event.preventDefault(); submit(); }} aria-busy={busy}>
      <fieldset disabled={busy} className={styles.fields}>
        <EmailField value={email} onChange={value => change("email", value)} />
        <EmailCodeField value={code} onChange={value => change("code", value)} seconds={seconds}
          disabled={disabled} sending={pending === "send"} onSend={sendCode} />
      </fieldset>
      <div className={styles.feedback} role={error ? "alert" : "status"}>{error || notice}</div>
      <button className={styles.primary} type="submit" disabled={busy || disabled} aria-busy={primaryBusy} aria-label={primaryBusy ? "处理中" : undefined}>
        <ActionContent pending={primaryBusy}>登录</ActionContent>
      </button>
    </form>
    <div className={styles.otherMethods} inert={busy}>
      <div className={styles.divider}>其他登录方式</div>
      {googleControl}
    </div>
  </section>;
}
