"use client";

import { ChevronLeft, KeyRound, LoaderCircle, LockKeyhole, Mail, X } from "lucide-react";
import { useEffect, useId, useRef, type PointerEvent, type ReactNode } from "react";
import { normalizeEmail } from "@/domain/identity-access/model";
import type { useEmailLogin } from "@/hooks/use-email-login";
import { EmailField } from "./email-field";
import { EmailCodeField, PasswordField } from "./credential-fields";
import styles from "./login-panel.module.css";

type Login = ReturnType<typeof useEmailLogin>;
interface Props {
  login: Omit<Login, "context" | "googleLogin">;
  googleControl: ReactNode;
  notice?: string;
  onClose: () => void;
}

const headings = {
  code: ["登录", "", "登录"],
  password: ["登录", "", "登录"],
  register: ["创建账户", "请验证邮箱并确认密码", "注册并登录"],
  recover: ["忘记密码", "我们会向你的邮箱发送验证码", "发送验证码"],
  "verify-reset": ["验证邮箱", "", "下一步"],
  "new-password": ["设置新密码", "请使用 12 至 128 个字符", "重置密码"],
} as const;
const recoveryScreens = {
  recover: { icon: KeyRound, step: 1 },
  "verify-reset": { icon: Mail, step: 2 },
  "new-password": { icon: LockKeyhole, step: 3 },
};

function passwordLoginFocusField(email: string) {
  try {
    normalizeEmail(email);
    return "password";
  } catch {
    return "email";
  }
}

export function EmailLoginPanel({ login, googleControl, onClose, notice: intentNotice }: Props) {
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<number | null>(null);
  const { state, pending, disabled, seconds, error, notice, change, navigate, submit, sendCode } = login;
  const { screen, email, code, password, confirmation, challenge } = state;
  const entry = screen === "code" || screen === "password";
  const recovery = !entry && screen !== "register" ? recoveryScreens[screen] : null;
  const Icon = recovery?.icon;
  const [title, subtitle, action] = headings[screen];
  const canResume = screen === "recover" && challenge?.purpose === "reset" && challenge.email === email.trim().toLowerCase() && seconds > 0;
  const verifying = screen === "verify-reset";
  const resetting = screen === "new-password";
  const busy = pending !== null;
  const description = entry ? intentNotice : verifying ? `${challenge?.deliveryStatus === "sent" ? "验证码已发送至" : "请检查邮箱"} ${email}` : subtitle;
  const feedback = error || notice || (screen === "password" ? "首次注册需验证邮箱" : "");
  const previous = verifying ? "recover" : "password";
  const primaryBusy = pending === "submit" || pending === "google" || (pending === "send" && screen === "recover");
  const lastScreen = useRef(screen);
  const lastChallenge = useRef(challenge?.challengeId);

  useEffect(() => {
    if (busy) return;
    const sent = challenge && lastChallenge.current !== challenge.challengeId;
    const moved = screen !== lastScreen.current;
    lastChallenge.current = challenge?.challengeId;
    lastScreen.current = screen;
    if (!moved && !sent) return;
    let name = "email";
    if (sent || verifying) name = "email-code";
    else if (resetting) name = "password";
    else if (screen === "password") name = passwordLoginFocusField(email);
    const field = panel.current?.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    if (moved) panel.current?.scrollTo?.(0, 0);
    field?.focus({ preventScroll: true });
    field?.scrollIntoView?.({ block: "nearest" });
  }, [busy, challenge, screen, verifying, resetting, email]);

  function endDrag(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const start = drag.current;
    drag.current = null;
    panel.current?.style.removeProperty("--drawer-offset");
    if (!cancelled && start !== null && event.clientY - start > 90) onClose();
  }

  return <section ref={panel} className={styles.loginPanel} data-glass="overlay" data-login-state={screen}
    aria-labelledby={id} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }}>
    <div className={styles.handle} aria-hidden onPointerDown={event => {
      if (event.button !== 0) return;
      drag.current = event.clientY;
      event.currentTarget.setPointerCapture(event.pointerId);
    }} onPointerMove={event => {
      if (drag.current !== null) panel.current?.style.setProperty("--drawer-offset", `${Math.max(0, event.clientY - drag.current)}px`);
    }} onPointerUp={event => endDrag(event)} onPointerCancel={event => endDrag(event, true)} />
    <button type="button" className={styles.close} aria-label="关闭登录" onClick={onClose}><X aria-hidden /></button>
    <header className={styles.heading}>
      {recovery && <span className={styles.step}>{recovery.step} / 3</span>}
      {Icon && <span className={styles.icon}><Icon aria-hidden /></span>}
      <h2 id={id}>{title}</h2>
      {description && <p>{description}</p>}
    </header>
    <form method="post" noValidate onSubmit={event => { event.preventDefault(); submit(); }} aria-busy={busy}>
      <fieldset disabled={busy} className={styles.fields}>
        {entry && <div role="radiogroup" aria-label="邮箱登录方式" className={styles.switcher}>
          {(["code", "password"] as const).map(mode => <label key={mode}>
            <input type="radio" name="login-method" checked={screen === mode} onChange={() => navigate(mode)} />
            <span>{mode === "code" ? "验证码登录" : "密码登录"}</span>
          </label>)}
        </div>}
        {!verifying && !resetting && <EmailField value={email} onChange={value => change("email", value)} />}
        {(screen === "code" || screen === "register" || verifying) &&
          <EmailCodeField value={code} onChange={value => change("code", value)} seconds={seconds} disabled={disabled} sending={pending === "send"}
            onSend={sendCode} recovery={verifying} />}
        {(screen === "password" || screen === "register" || resetting) &&
          <PasswordField key={screen} label={resetting ? "新密码" : "密码"} value={password}
            onChange={value => change("password", value)} onForgot={screen === "password" ? () => navigate("recover") : undefined} />}
        {(screen === "register" || resetting) && <PasswordField confirm label={resetting ? "确认新密码" : "确认密码"}
          value={confirmation} onChange={value => change("confirmation", value)} />}
      </fieldset>
      <div className={styles.feedback} role={error ? "alert" : "status"}>{feedback}</div>
      <button className={styles.primary} type="submit" disabled={busy || disabled}>
        {primaryBusy && <LoaderCircle className={styles.spinner} aria-hidden />}{primaryBusy ? "处理中…" : canResume ? "继续验证" : action}
      </button>
    </form>
    {!entry && <div className={styles.hint}>
      {resetting ? "重置成功后请重新登录" :
        <><button type="button" disabled={busy} onClick={() => navigate(previous)}>
          <ChevronLeft aria-hidden />{verifying ? "更换邮箱" : "返回登录"}
        </button>
        {screen === "register" && <button type="button" disabled={busy} onClick={() => navigate("recover")}>忘记密码？</button>}</>}
    </div>}
    {entry && <div className={styles.otherMethods} inert={busy}>
      <div className={styles.divider}>其他登录方式</div>
      {googleControl}
    </div>}
  </section>;
}
