"use client";

import { ActionContent } from "@/components/ui/mobius-loader";
import { useId } from "react";
import styles from "./email-login.module.css";

interface FieldProps {
  value: string;
  onChange: (value: string) => void;
}

export function EmailCodeField({ value, onChange, seconds, disabled, sending, onSend }: FieldProps & {
  seconds: number; disabled: boolean; sending: boolean; onSend: () => void;
}) {
  const id = useId();
  const input = <input id={id} name="email-code" type="text" inputMode="numeric" autoComplete="one-time-code"
    aria-label="邮箱验证码" maxLength={6} placeholder="6 位验证码" value={value}
    onChange={event => onChange(event.target.value)} />;
  const resend = <button type="button" className={styles.resend} disabled={disabled || sending || seconds > 0} onClick={onSend}
    aria-busy={sending} aria-label={sending ? "正在发送验证码" : undefined}>
    <ActionContent pending={sending}>
      {seconds ? `${seconds} 秒后重发` : "获取验证码"}
    </ActionContent>
  </button>;
  return <div className={styles.field}>
    <label htmlFor={id}>验证码</label>
    <div className={styles.control}>{input}{resend}</div>
  </div>;
}
