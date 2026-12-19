"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Account } from "@/domain/identity-access/model";
import { authBrowserClient } from "@/infrastructure/identity-access/auth-browser-client";

export function useAccountSession() {
  const [account, setAccount] = useState<Account | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const channel = useRef<BroadcastChannel | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++generation.current;
    try {
      const result = await authBrowserClient.session();
      if (version === generation.current) { setAccount(result.account); setError(""); }
    } catch {
      if (version === generation.current) { setAccount(null); setError("会话检查失败，请重试"); }
    } finally {
      if (version === generation.current) setChecking(false);
    }
  }, []);
  const acceptAccount = useCallback((value: Account | null) => {
    generation.current++;
    setChecking(false);
    setAccount(value);
    setError("");
    channel.current?.postMessage("session-changed");
  }, []);
  useEffect(() => {
    const revision = generation;
    const timer = setTimeout(refresh, 0);
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("roadbook-identity-session");
      channel.current.onmessage = () => void refresh();
    }
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearTimeout(timer); revision.current++; channel.current?.close(); channel.current = null; document.removeEventListener("visibilitychange", onVisible); };
  }, [refresh]);
  useEffect(() => {
    const expire = (event: Event) => {
      if (!account || (event as CustomEvent<string>).detail !== account.id) return;
      generation.current++;
      setAccount(null);
      setError("登录已过期，请重新登录");
    };
    window.addEventListener("roadbook-session-expired", expire);
    return () => window.removeEventListener("roadbook-session-expired", expire);
  }, [account]);
  const logout = async () => {
    try { const context = await authBrowserClient.context(); await authBrowserClient.logout(context.csrf); acceptAccount(null); }
    catch { setError("暂时无法退出登录，请稍后重试。"); }
  };
  return { account, checking, refresh, error, acceptAccount, logout };
}
