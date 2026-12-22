"use client";

import { MobiusLoader } from "@/components/ui/mobius-loader";
import { NativeDialog } from "@/components/ui/native-dialog";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Account } from "@/domain/identity-access/model";
import { cachedLoginForm, loadLoginForm } from "./login-form-loader";
import styles from "./account-entry.module.css";

export interface AccountLoginProps {
  inSheet?: boolean;
  notice?: string;
  onClose: () => void;
  onAuthenticated: (account: Account) => void;
}

export function AccountLoginDialog({ inSheet = false, ...props }: AccountLoginProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState(cachedLoginForm);
  const AccountLoginForm = form?.default;
  const [status, setStatus] = useState<"waiting" | "loading" | "failed">("waiting");

  useEffect(() => {
    if (form) return;
    let active = true;
    const timer = window.setTimeout(() => setStatus("loading"), 200);
    void loadLoginForm().then(loaded => {
      if (active) setForm(loaded);
    }, () => {
      window.clearTimeout(timer);
      if (active) setStatus("failed");
    });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [form]);

  // 桌面立即阻断背景交互。跨断点仅切换原生对话框模式，保留同一份表单。
  useLayoutEffect(() => {
    const element = dialog.current!;
    if (inSheet) {
      element.open = true;
      element.focus({ preventScroll: true });
    } else {
      element.showModal();
    }
    return () => element.close();
  }, [inSheet]);

  return (
    <NativeDialog ref={dialog} data-sheet-gesture-ignore className={styles.dialog} aria-label="登录 Roadbook"
      onCancel={event => { event.preventDefault(); props.onClose(); }}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        props.onClose();
      }}
    >
      {AccountLoginForm ? <AccountLoginForm inSheet={inSheet} {...props} /> : status === "failed" ? (
        <div className={styles.loading} role="alert">
          登录表单加载失败，请重新打开。<button onClick={props.onClose}>关闭</button>
        </div>
      ) : (
        <p role="status" aria-label="正在打开登录…" className={styles.loading}>
          {status === "loading" && <MobiusLoader size="lg" />}
        </p>
      )}
    </NativeDialog>
  );
}
