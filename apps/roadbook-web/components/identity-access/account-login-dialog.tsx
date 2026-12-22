"use client";

import { MobiusLoader } from "@/components/ui/mobius-loader";
import { lazy, Suspense, useLayoutEffect, useRef } from "react";
import type { Account } from "@/domain/identity-access/model";
import styles from "./account-entry.module.css";

const AccountLoginForm = lazy(() => import("./account-login-form"));

export interface AccountLoginProps {
  inSheet?: boolean;
  notice?: string;
  onClose: () => void;
  onAuthenticated: (account: Account) => void;
}

export function AccountLoginDialog({ inSheet = false, ...props }: AccountLoginProps) {
  const dialog = useRef<HTMLDialogElement>(null);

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
    <dialog ref={dialog} data-sheet-gesture-ignore className={styles.dialog} aria-label="登录 Roadbook"
      onCancel={event => { event.preventDefault(); props.onClose(); }}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        props.onClose();
      }}
    >
      <Suspense fallback={<p role="status" aria-label="正在打开登录…" className={styles.loading}><MobiusLoader size="lg" /></p>}>
        <AccountLoginForm inSheet={inSheet} {...props} />
      </Suspense>
    </dialog>
  );
}
