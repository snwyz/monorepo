"use client";

import { ActionContent } from "@/components/ui/mobius-loader";
import { Eye, EyeOff, LockKeyhole } from "lucide-react";
import { useId, useState } from "react";
import styles from "./email-login.module.css";

interface FieldProps {
  value: string;
  onChange: (value: string) => void;
}

export function PasswordField({ label, value, onChange, onForgot, confirm }: FieldProps & {
  label: string; onForgot?: () => void; confirm?: boolean;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return <div className={styles.field}>
    <div className={styles.row}>
      <label htmlFor={id}>{label}</label>
      {onForgot && <button type="button" onClick={onForgot}>忘记密码？</button>}
    </div>
    <div className={styles.control}>
      <LockKeyhole aria-hidden />
      <input id={id} type={visible ? "text" : "password"} maxLength={128} autoCapitalize="none" spellCheck={false}
        name={confirm ? "confirm-password" : "password"} autoComplete={onForgot ? "current-password" : "new-password"}
        placeholder={confirm ? "请再次输入密码" : onForgot ? "请输入密码" : "12 至 128 个字符"}
        value={value} onChange={event => onChange(event.target.value)} />
      <button type="button" className={styles.eye} aria-label={`${visible ? "隐藏" : "显示"}${label}`}
        onClick={() => setVisible(!visible)}><Icon aria-hidden /></button>
    </div>
  </div>;
}

export function EmailCodeField({ value, onChange, seconds, disabled, sending, onSend, recovery }: FieldProps & {
  seconds: number; disabled: boolean; sending: boolean; onSend: () => void; recovery: boolean;
}) {
  const id = useId();
  const input = <input id={id} name="email-code" type="text" inputMode="numeric" autoComplete="one-time-code"
    aria-label="邮箱验证码" maxLength={6} placeholder={recovery ? "" : "6 位验证码"} value={value}
    onChange={event => onChange(event.target.value)} />;
  const resend = <button type="button" className={styles.resend} disabled={disabled || sending || seconds > 0} onClick={onSend}
    aria-busy={sending} aria-label={sending ? "正在发送验证码" : undefined}>
    <ActionContent pending={sending}>
      {seconds ? recovery ? `${seconds} 秒后可重新发送` : `${seconds} 秒后重发` : recovery ? "重新发送" : "获取验证码"}
    </ActionContent>
  </button>;
  if (recovery) return <div className={styles.verification}>
    <div className={styles.digits}>
      {Array.from({ length: 6 }, (_, index) => <span aria-hidden key={index} data-active={index === value.length}>{value[index]}</span>)}
      {input}
    </div>
    {resend}
  </div>;
  return <div className={styles.field}>
    <label htmlFor={id}>验证码</label>
    <div className={styles.control}>{input}{resend}</div>
  </div>;
}
