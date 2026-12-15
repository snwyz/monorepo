export type LoginScreen = "code" | "password" | "register" | "recover" | "verify-reset" | "new-password";
export type EmailPurpose = "login" | "register" | "reset";
export interface EmailChallenge {
  challengeId: string;
  expiresAt: number;
  resendAt: number;
  deliveryStatus: "sent" | "unknown";
}
export interface LoginPanelState {
  screen: LoginScreen;
  email: string;
  code: string;
  password: string;
  confirmation: string;
  challenge: (EmailChallenge & { email: string; purpose: EmailPurpose }) | null;
  ticket: string;
}
export const initialLoginState: LoginPanelState = {
  screen: "code", email: "", code: "", password: "", confirmation: "", challenge: null, ticket: "",
};

export function purposeFor(screen: LoginScreen): EmailPurpose {
  if (screen === "register") return "register";
  if (screen === "code" || screen === "password") return "login";
  return "reset";
}

export function passwordIssue(password: string, confirmation: string) {
  if (Array.from(password).length < 12 || password.length > 128 || !password.trim()) return "请使用 12 至 128 个字符的密码。";
  if (password !== confirmation) return "两次输入的密码不一致。";
  return "";
}
