"use client";
import { lazy, Suspense, useState } from "react";
import { UserRound } from "lucide-react";
import { useAccountSession } from "@/hooks/use-account-session";
import styles from "./account-entry.module.css";

const AccountLoginDialog = lazy(() => import("./account-login-dialog").then(module => ({ default: module.AccountLoginDialog })));
export function AccountEntry() {
  const session = useAccountSession();
  const [open, setOpen] = useState(false);
  const [accountMenu, setAccountMenu] = useState(false);
  return <div className={styles.entry}>
    <button type="button" className={styles.trigger} data-glass="surface" aria-label={session.account ? `账号：${session.account.displayName}` : "登录账号"} aria-expanded={open || accountMenu} onClick={() => session.account ? setAccountMenu(value => !value) : setOpen(true)}><UserRound /><span>{session.account ? session.account.displayName : "登录"}</span></button>
    {accountMenu && session.account && <section className={styles.accountMenu} data-glass="overlay" aria-label="账号信息"><strong>{session.account.displayName}</strong><button type="button" onClick={() => { void session.logout(); setAccountMenu(false); }}>退出登录</button></section>}
    {session.error && <p role="alert" className={styles.error}>{session.error}</p>}
    {open && <Suspense fallback={<p role="status" className={styles.error}>正在打开登录…</p>}><AccountLoginDialog onClose={() => setOpen(false)} onAuthenticated={account => { session.acceptAccount(account); setOpen(false); }} /></Suspense>}
  </div>;
}
