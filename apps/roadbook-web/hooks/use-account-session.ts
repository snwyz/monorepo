"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Account } from "@/domain/identity-access/model";
import { authBrowserClient } from "@/infrastructure/identity-access/auth-browser-client";

export function useAccountSession() {
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const channel = useRef<BroadcastChannel | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++generation.current;
    try {
      const result = await authBrowserClient.session();
      if (version === generation.current) { setAccount(result.account); setError(""); }
    } catch {
      if (version === generation.current) setAccount(null);
    }
  }, []);
  const acceptAccount = useCallback((value: Account | null) => {
    generation.current++;
    setAccount(value);
    setError("");
    channel.current?.postMessage("session-changed");
  }, []);
  useEffect(() => {
    const revision = generation;
    const version = ++revision.current;
    void authBrowserClient.session().then(result => {
      if (version === revision.current) { setAccount(result.account); setError(""); }
    }).catch(() => { if (version === revision.current) setAccount(null); });
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("roadbook-identity-session");
      channel.current.onmessage = () => void refresh();
    }
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { revision.current++; channel.current?.close(); channel.current = null; document.removeEventListener("visibilitychange", onVisible); };
  }, [refresh]);
  const logout = async () => {
    try { const context = await authBrowserClient.context(); await authBrowserClient.logout(context.csrf); acceptAccount(null); }
    catch { setError("暂时无法退出登录，请稍后重试。"); }
  };
  return { account, error, acceptAccount, logout };
}
