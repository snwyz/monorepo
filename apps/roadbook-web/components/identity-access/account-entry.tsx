"use client";

import { ChevronDown, Power, UserRound } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { useAccountSession } from "@/hooks/use-account-session";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RouteAvatar } from "./route-avatar";
import styles from "./account-entry.module.css";
import { AccountLoginDialog } from "./account-login-dialog";
import { scheduleLoginFormPreload } from "./login-form-loader";

const mobileQuery = "(max-width: 760px)";
function subscribeLoginLayout(onChange: () => void) {
  const media = window.matchMedia?.(mobileQuery);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

type EntryRef = RefObject<HTMLButtonElement | null>;
type LoginContinuation = { notice: string; resume: (owner: string) => void };
type AccountAccess = Pick<ReturnType<typeof useAccountSession>, "account" | "error" | "checking" | "refresh"> & {
  loginPanel: ReactNode;
  loginInSheet: boolean;
  cancel: () => void;
  showLogin: (source: EntryRef, onCancel?: () => void, next?: LoginContinuation) => void;
  signOut: (source: EntryRef) => void;
};
const AccountContext = createContext<AccountAccess | null>(null);

// 两种布局共用一次会话读取，切换搜索状态或窗口宽度不卸载登录对话框。
export function AccountAccessProvider({ children }: { children: ReactNode }) {
  const { account, checking, refresh, logout, error, acceptAccount } = useAccountSession();
  const [attempt, setAttempt] = useState(0);
  const activeAttempt = useRef(0);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!checking && !account && !open) return scheduleLoginFormPreload();
  }, [checking, account, open]);
  const mobile = useSyncExternalStore(subscribeLoginLayout, () => window.matchMedia?.(mobileQuery).matches ?? false, () => false);
  const loginInSheet = open && mobile;
  const [notice, setNotice] = useState("");
  const source = useRef<EntryRef | null>(null);
  const continuation = useRef<LoginContinuation | undefined>(undefined);
  const cancelLogin = useRef<(() => void) | undefined>(undefined);
  const showLogin = (entry: EntryRef, onCancel?: () => void, next?: LoginContinuation) => {
    cancelLogin.current?.();
    setAttempt(++activeAttempt.current);
    continuation.current = next;
    cancelLogin.current = onCancel;
    source.current = entry;
    setNotice(next?.notice ?? "");
    setOpen(true);
  };
  const signOut = (entry: EntryRef) => {
    source.current = entry;
    void logout();
  };

  // 登录入口与已登录菜单是两个独立控件。只为主动切换身份的用户恢复焦点。
  useEffect(() => {
    if (open || !source.current) return;
    const button = source.current.current;
    if (document.activeElement === document.body) button?.focus({ preventScroll: true });
    source.current = null;
  }, [open, account?.id, error]);

  const cancel = () => {
    if (attempt !== activeAttempt.current) return;
    activeAttempt.current++;
    continuation.current = undefined;
    cancelLogin.current?.();
    cancelLogin.current = undefined;
    setOpen(false);
  };
  // 其他页面建立会话时，旧登录意图不能随会话刷新执行。
  const [priorOwner, setPriorOwner] = useState(account?.id);
  if (priorOwner !== account?.id) {
    setPriorOwner(account?.id);
    if (open) setOpen(false);
  }
  const loginPanel = open && (
    <AccountLoginDialog key={attempt} inSheet={loginInSheet} notice={notice}
      onClose={cancel}
      onAuthenticated={value => {
        if (attempt !== activeAttempt.current) return;
        activeAttempt.current++;
        cancelLogin.current = undefined;
        const next = continuation.current;
        continuation.current = undefined;
        acceptAccount(value);
        setOpen(false);
        next?.resume(value.id);
      }}
    />
  );
  return <AccountContext.Provider value={{ account, checking, refresh, signOut, error, showLogin, loginPanel, loginInSheet, cancel }}>
    {children}
  </AccountContext.Provider>;
}

export function useAccountAccess() {
  const access = useContext(AccountContext);
  if (!access) throw new Error("云端路线需要账号会话");
  return access;
}

export function AccountEntry({ placement }: { placement: "toolbar" | "mobile" }) {
  const access = useContext(AccountContext);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!access) throw new Error("账号入口需要账号会话");
  const { account, signOut, error, showLogin } = access;
  const mobile = placement === "mobile";
  const className = mobile ? styles.mobile : styles.toolbar;

  if (!account) {
    return (
      <div key="login" className={className}>
        <button
          ref={trigger}
          className={styles.trigger}
          type="button"
          data-glass={mobile ? "surface" : undefined}
          aria-label="登录账号"
          title="登录账号"
          aria-haspopup="dialog"
          onClick={() => showLogin(trigger)}
        >
          <UserRound aria-hidden="true" />
          {mobile && <span>登录</span>}
        </button>
      </div>
    );
  }

  const name = account.displayName.trim() || "旅行者";
  const label = `账号：${name}`;
  return (
    <div key={account.id} className={className} data-signed-in="true">
      <Popover>
        <PopoverTrigger asChild>
          <button
            ref={trigger}
            type="button"
            className={styles.trigger}
            data-glass={mobile ? "surface" : undefined}
            aria-label={label}
            title={label}
          >
            {mobile ? <UserRound aria-hidden="true" /> : <RouteAvatar seedKey={account.id} />}
            <bdi className={styles.name}>{name}</bdi>
            {!mobile && <ChevronDown className={styles.chevron} aria-hidden="true" />}
          </button>
        </PopoverTrigger>
        <PopoverContent
          className={styles.accountMenu}
          data-glass="overlay"
          aria-label="账号信息"
          placement="bottomRight"
          alignOffset={mobile ? 0 : -5}
          sideOffset={mobile ? 8 : 10}
          onOpenAutoFocus={event => {
            // 进入面板时先读账号信息，避免连续按回车直接退出。
            event.preventDefault();
            if (event.target instanceof HTMLElement) event.target.focus();
          }}
        >
          <div className={styles.identity}>
            <strong dir="auto">{name}</strong>
            {account.maskedEmail && <span dir="ltr">{account.maskedEmail}</span>}
          </div>
          <PopoverClose asChild>
            <button type="button" aria-label="退出登录" title="退出登录" onClick={() => signOut(trigger)}>
              <Power aria-hidden="true" />
            </button>
          </PopoverClose>
        </PopoverContent>
      </Popover>
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </div>
  );
}
