export interface EmailChallenge {
  challengeId: string;
  expiresAt: number;
  resendAt: number;
  deliveryStatus: "sent" | "unknown";
}
export interface LoginPanelState {
  email: string;
  code: string;
  challenge: (EmailChallenge & { email: string }) | null;
}
export const initialLoginState: LoginPanelState = {
  email: "", code: "", challenge: null,
};
