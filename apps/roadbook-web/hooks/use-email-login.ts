"use client";
import { useEffect, useRef, useState } from "react";
import { normalizeEmail, type Account } from "@/domain/identity-access/model";
import { initialLoginState } from "@/domain/identity-access/login-panel-state";
import { authBrowserClient as api, LoginRequestError, type BrowserLoginContext } from "@/infrastructure/identity-access/auth-browser-client";

type Pending = "send" | "submit" | "google";
type Input = "email" | "code";
const unavailable = "登录服务暂时不可用，请稍后重试。";

export function useEmailLogin(onAuthenticated: (account: Account) => void) {
  const [state, setState] = useState(initialLoginState);
  const [context, setContext] = useState<BrowserLoginContext | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(0);
  const [retryAt, setRetryAt] = useState(0);
  const lifecycle = useRef<AbortController | null>(null);
  const loading = useRef<Promise<BrowserLoginContext> | null>(null);
  const busy = useRef(false);
  // 仅在当前登录面板内保留，补验时后端重新验签并核对浏览器和邮箱。
  const googleProof = useRef<string | null>(null);
  const { email, challenge, code } = state;
  const sameEmail = challenge?.email === email.trim().toLowerCase();
  const resendAt = Math.max(retryAt, sameEmail ? challenge.resendAt : 0);
  const seconds = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const current = sameEmail ? challenge : null;

  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    loading.current = api.context(controller.signal);
    void loading.current.then(value => {
      if (!controller.signal.aborted) setContext(value);
    }).catch(() => {
      if (!controller.signal.aborted) setOffline(true);
    }).finally(() => { if (!controller.signal.aborted) loading.current = null; });
    return () => controller.abort();
  }, []);

  const counting = seconds > 0;
  useEffect(() => {
    if (!counting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [counting]);

  function change(field: Input, value: string) {
    if (busy.current) return;
    setError("");
    setState(previous => ({
      ...previous,
      ...(field === "email" ? { code: "" } : {}),
      [field]: field === "code" ? value.replace(/\D/g, "").slice(0, 6) : value,
    }));
  }

  async function run(action: Pending, work: (csrf: string, signal: AbortSignal) => Promise<void>) {
    const signal = lifecycle.current?.signal;
    if (busy.current || !signal || signal.aborted) return;
    busy.current = true;
    setPending(action);
    setError("");
    try {
      const active = context ?? await (loading.current ?? api.context(signal));
      if (signal.aborted) return;
      setContext(active);
      setOffline(false);
      await work(active.csrf, signal);
    } catch (cause) {
      if (signal.aborted) return;
      const failure = cause instanceof LoginRequestError ? cause : new LoginRequestError("unavailable", unavailable);
      setError(failure.message);
      if (["expired", "forbidden", "google-failed", "identity-conflict"].includes(failure.code)) googleProof.current = null;
      if (failure.code === "expired" || failure.code === "forbidden") {
        setContext(null);
        setState(previous => ({ ...previous, challenge: null, code: "" }));
      }
      if (action === "send" && failure.retryAfter) {
        setNow(Date.now());
        setRetryAt(Date.now() + failure.retryAfter * 1000);
      }
    } finally {
      busy.current = false;
      if (!signal.aborted) setPending(null);
    }
  }

  function sendCode() {
    let address: string;
    try { address = normalizeEmail(email); }
    catch { setError("请输入有效的邮箱地址。"); return; }
    if (seconds > 0) { setError(`请在 ${seconds} 秒后重新获取验证码。`); return; }
    void run("send", async (csrf, signal) => {
      const result = await api.send(address, csrf, signal);
      if (signal.aborted) return;
      setNow(Date.now());
      if (result.deliveryStatus === "unknown") setError("发送结果尚未确认，请检查邮箱或稍后重试。");
      setState({ email: address, code: "", challenge: { ...result, email: address } });
    });
  }

  function submit() {
    if (!current) return sendCode();
    if (!/^\d{6}$/.test(code)) { setError("请输入 6 位邮箱验证码。"); return; }
    const { challengeId } = current;
    void run("submit", async (csrf, signal) => {
      const result = googleProof.current
        ? await api.google(googleProof.current, csrf, signal, { challengeId, code })
        : await api.verify(challengeId, code, csrf, signal);
      if (!signal.aborted) onAuthenticated(result.account);
    });
  }

  const googleLogin = (credential: string) => void run("google", async (csrf, signal) => {
    googleProof.current = null;
    try {
      const result = await api.google(credential, csrf, signal);
      if (!signal.aborted) onAuthenticated(result.account);
    } catch (cause) {
      if (!signal.aborted && cause instanceof LoginRequestError && cause.code === "google-email-required") {
        googleProof.current = credential;
      }
      throw cause;
    }
  });
  const disabled = context?.emailEnabled === false;
  return {
    state, context, pending, seconds, disabled, change, sendCode, submit, googleLogin,
    error: error || (offline ? unavailable : disabled ? "邮件服务暂未启用，暂时无法发送验证码。" : ""),
    notice: current?.deliveryStatus === "sent" ? "验证码已发送，请查收邮件。" : "",
  };
}
