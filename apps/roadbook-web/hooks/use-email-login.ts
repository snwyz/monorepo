"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeEmail, type Account } from "@/domain/identity-access/model";
import type { LoginPanelState } from "@/domain/identity-access/login-panel-state";
import { authBrowserClient, LoginRequestError, type BrowserLoginContext } from "@/infrastructure/identity-access/auth-browser-client";

const initialState: LoginPanelState = { phase: "entry", issue: null, email: "", code: "", expiresAt: 0, resendAt: 0, now: 0 };
export function useEmailLogin(onAuthenticated: (account: Account) => void) {
  const [state, setState] = useState(initialState);
  const [context, setContext] = useState<BrowserLoginContext | null>(null);
  const [error, setError] = useState("");
  const challengeId = useRef("");
  const busy = useRef(false);
  const lifecycle = useRef<AbortController | null>(null);
  const completion = useRef(onAuthenticated);
  useEffect(() => { completion.current = onAuthenticated; }, [onAuthenticated]);
  const resetContext = useCallback(async (signal?: AbortSignal) => {
    const value = await authBrowserClient.context(signal);
    if (!signal?.aborted) setContext(value);
    return value;
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    void authBrowserClient.context(controller.signal).then(value => {
      if (!controller.signal.aborted) setContext(value);
    }).catch(() => { if (!controller.signal.aborted) setError("登录服务暂时不可用，请稍后重试。"); });
    const timer = setInterval(() => setState(previous => {
      const now = Date.now();
      return { ...previous, now, issue: previous.phase === "code" && previous.expiresAt > 0 && now >= previous.expiresAt ? "expired" : previous.issue };
    }), 1000);
    return () => { controller.abort(); clearInterval(timer); };
  }, []);
  const operation = async (phase: LoginPanelState["phase"], work: (activeContext: BrowserLoginContext, signal: AbortSignal) => Promise<void>) => {
    const controller = lifecycle.current;
    if (busy.current || !controller || controller.signal.aborted) return;
    busy.current = true;
    setError("");
    setState(previous => ({ ...previous, phase, issue: null }));
    try { await work(context ?? await resetContext(controller.signal), controller.signal); }
    catch (cause) {
      if (controller.signal.aborted) return;
      const failure = cause instanceof LoginRequestError ? cause : new LoginRequestError("unavailable", "暂时无法完成登录，请稍后重试。");
      setError(failure.message);
      setState(previous => ({ ...previous, phase: phase === "verifying" || (phase === "sending" && Boolean(challengeId.current)) ? "code" : "entry", issue: failure.code === "attempt-limit" || failure.code === "expired" ? failure.code : null, resendAt: failure.retryAfter ? Date.now() + failure.retryAfter * 1000 : previous.resendAt }));
      if (failure.code === "expired" || failure.code === "forbidden") setContext(null);
    } finally { busy.current = false; }
  };
  const sendCode = () => {
    if (Date.now() < state.resendAt) return;
    let email: string;
    try { email = normalizeEmail(state.email); }
    catch { setState(previous => ({ ...previous, issue: "invalid-email" })); return; }
    void operation("sending", async (active, signal) => {
      const result = await authBrowserClient.send(email, active.csrf, signal);
      if (signal.aborted) return;
      challengeId.current = result.challengeId;
      if (result.deliveryStatus === "unknown") setError("发送结果尚未确认，请稍后查看邮箱；倒计时结束后可重试。");
      setState(previous => ({ ...previous, phase: "code", email, code: "", issue: null, now: Date.now(), expiresAt: result.expiresAt, resendAt: result.resendAt }));
    });
  };
  const verifyCode = () => {
    if (!/^\d{6}$/.test(state.code)) return;
    void operation("verifying", async (active, signal) => {
      const result = await authBrowserClient.verify(challengeId.current, state.code, active.csrf, signal);
      if (!signal.aborted) completion.current(result.account);
    });
  };
  const googleLogin = (credential: string) => void operation("google", async (active, signal) => {
    const result = await authBrowserClient.google(credential, active.csrf, signal);
    if (!signal.aborted) completion.current(result.account);
  });
  return { state, context, error, sendCode, verifyCode, googleLogin,
    setEmail: (email: string) => { if (!busy.current) { setError(""); setState(previous => ({ ...previous, email, issue: null })); } },
    setCode: (code: string) => { if (!busy.current) { setError(""); setState(previous => ({ ...previous, code: code.replace(/\D/g, "").slice(0, 6), issue: previous.issue === "invalid-code" ? null : previous.issue })); } },
    editEmail: () => { if (!busy.current) { challengeId.current = ""; setError(""); setState(previous => ({ ...initialState, email: previous.email, now: Date.now() })); } },
  };
}
