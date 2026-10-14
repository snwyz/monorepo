export interface LoginPanelState {
  phase: "entry" | "sending" | "code" | "verifying" | "google";
  issue: "invalid-email" | "invalid-code" | "expired" | "send-failed" | "attempt-limit" | null;
  email: string;
  code: string;
  expiresAt: number;
  resendAt: number;
  now: number;
}
