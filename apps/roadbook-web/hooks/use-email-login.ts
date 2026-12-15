"use client";
import { useEffect, useRef, useState } from "react";
import { normalizeEmail, type Account } from "@/domain/identity-access/model";
import { initialLoginState, passwordIssue, purposeFor } from "@/domain/identity-access/login-panel-state";
import { authBrowserClient as api, LoginRequestError, type BrowserLoginContext } from "@/infrastructure/identity-access/auth-browser-client";

type Pending = "send" | "submit" | "google";
type Input = "email" | "code" | "password" | "confirmation";
const unavailable = "登录服务暂时不可用，请稍后重试。";

export function useEmailLogin(onAuthenticated: (account: Account) => void) {
  const [state, setState] = useState(initialLoginState);
  const [context, setContext] = useState<BrowserLoginContext | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(0);
  const [retryAt, setRetryAt] = useState(0);
  const lifecycle = useRef<AbortController | null>(null);
  const loading = useRef<Promise<BrowserLoginContext> | null>(null);
  const busy = useRef(false);
  const { email, password, confirmation, challenge, code, screen, ticket } = state;
  const purpose = purposeFor(screen);
  const sameEmail = challenge?.email === email.trim().toLowerCase();
  const resendAt = Math.max(retryAt, sameEmail ? challenge.resendAt : 0);
  const seconds = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const current = sameEmail && challenge.purpose === purpose ? challenge : null;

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
    setNotice("");
    setState(previous => ({
      ...previous,
      ...(field === "email" ? { code: "", ticket: "" } : {}),
      [field]: field === "code" ? value.replace(/\D/g, "").slice(0, 6) : value,
    }));
  }

  function navigate(next: "code" | "password" | "recover") {
    if (busy.current) return;
    setError("");
    setNotice("");
    setState({ ...initialLoginState, email, screen: next, challenge });
  }

  async function run(action: Pending, work: (csrf: string, signal: AbortSignal) => Promise<void>) {
    const signal = lifecycle.current?.signal;
    if (busy.current || !signal || signal.aborted) return;
    busy.current = true;
    setPending(action);
    setError("");
    setNotice("");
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
      if (failure.code === "password-required" && screen === "password") {
        setState(previous => ({ ...previous, screen: "register", confirmation: "", code: "" }));
      }
      if (failure.code === "account-exists" || failure.code === "no-account") {
        setState({ ...initialLoginState, email, screen: failure.code === "account-exists" ? "password" : "code", challenge });
      }
      if (failure.code === "expired" || failure.code === "forbidden") {
        setContext(null);
        setState(previous => ({ ...previous, screen: purpose === "reset" ? "recover" : screen,
          ticket: "", challenge: null, code: "", password: "", confirmation: "" }));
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
    if (current && screen === "recover" && seconds > 0 && current.expiresAt > Date.now()) {
      setState(previous => ({ ...previous, screen: "verify-reset" }));
      return;
    }
    if (seconds > 0) { setError(`请在 ${seconds} 秒后重新获取验证码。`); return; }
    void run("send", async (csrf, signal) => {
      const result = await api.send(address, purpose, csrf, signal);
      if (signal.aborted) return;
      setNow(Date.now());
      if (result.deliveryStatus === "unknown") setError("发送结果尚未确认，请检查邮箱或稍后重试。");
      setState(previous => ({
        ...previous, screen: purpose === "reset" ? "verify-reset" : screen, email: address,
        code: "", ticket: "", challenge: { ...result, email: address, purpose },
      }));
    });
  }

  function submit() {
    if (screen === "recover") return sendCode();
    let address: string;
    try { address = normalizeEmail(email); }
    catch { setError("请输入有效的邮箱地址。"); return; }
    if (screen === "password") {
      if (!password) { setError("请输入密码。"); return; }
      void run("submit", async (csrf, signal) => {
        const result = await api.loginPassword(address, password, csrf, signal);
        if (!signal.aborted) onAuthenticated(result.account);
      });
      return;
    }
    if (screen === "register" || screen === "new-password") {
      const issue = passwordIssue(password, confirmation);
      if (issue) { setError(issue); return; }
    }
    if (!current) return sendCode();
    if (screen !== "new-password" && !/^\d{6}$/.test(code)) { setError("请输入 6 位邮箱验证码。"); return; }
    const { challengeId } = current;
    void run("submit", async (csrf, signal) => {
      if (screen === "verify-reset") {
        const result = await api.verifyReset(challengeId, code, csrf, signal);
        if (!signal.aborted) setState(previous => ({ ...previous, code: "", ticket: result.ticket, screen: "new-password" }));
        return;
      }
      if (screen === "new-password") {
        await api.reset({ challengeId, ticket, password, confirmation }, csrf, signal);
        if (signal.aborted) return;
        setState({ ...initialLoginState, email: address, screen: "password" });
        setNotice("密码已重置，请使用新密码登录。");
        return;
      }
      const result = screen === "register"
        ? await api.register({ challengeId, code, password, confirmation }, csrf, signal)
        : await api.verify(challengeId, code, csrf, signal);
      if (!signal.aborted) onAuthenticated(result.account);
    });
  }

  const googleLogin = (credential: string) => void run("google", async (csrf, signal) => {
    const result = await api.google(credential, csrf, signal);
    if (!signal.aborted) onAuthenticated(result.account);
  });
  const needsMail = screen !== "password" && screen !== "new-password";
  const disabled = needsMail && context?.emailEnabled === false;
  return {
    state, context, pending, seconds, disabled, change, navigate, sendCode, submit, googleLogin,
    error: error || (offline ? unavailable : disabled ? "邮件服务暂未启用，暂时无法发送验证码。" : ""),
    notice: notice || (current && (screen === "code" || screen === "register") && current.deliveryStatus === "sent" ? "验证码已发送，请查收邮件。" : ""),
  };
}
