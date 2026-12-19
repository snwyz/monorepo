"use client";

import { useEmailLogin } from "@/hooks/use-email-login";
import type { AccountLoginProps } from "./account-login-dialog";
import { EmailLoginPanel } from "./email-login-panel";
import { GoogleLoginControl } from "./google-login-control";

export default function AccountLoginForm({ onClose, onAuthenticated, notice, inSheet }: AccountLoginProps) {
  const login = useEmailLogin(onAuthenticated);
  return <EmailLoginPanel inSheet={inSheet} login={login} onClose={onClose} notice={notice}
    googleControl={<GoogleLoginControl context={login.context} onCredential={login.googleLogin} unavailable={!login.context && Boolean(login.error)} />}
  />;
}
