interface GoogleCredential { credential: string }
export interface GoogleIdentityApi {
  initialize(options: { client_id: string; callback: (response: GoogleCredential) => void; nonce: string; auto_select: boolean; cancel_on_tap_outside: boolean; use_fedcm_for_prompt: boolean }): void;
  renderButton(element: HTMLElement, options: { type: "icon"; theme: string; size: string; shape: "circle"; text: string; locale: string }): void;
  prompt(): void;
  cancel(): void;
  disableAutoSelect(): void;
}
declare global { interface Window { google?: { accounts?: { id?: GoogleIdentityApi } } } }
let load: Promise<GoogleIdentityApi> | undefined;
export function loadGoogleIdentity(): Promise<GoogleIdentityApi> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (load) return load;
  load = new Promise<GoogleIdentityApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.referrerPolicy = "strict-origin-when-cross-origin";
    const fail = () => {
      clearTimeout(timer);
      script.onerror = script.onload = null;
      script.remove();
      load = undefined;
      reject(new Error("Google 登录暂时不可用"));
    };
    const timer = setTimeout(fail, 8000);
    script.onerror = fail;
    script.onload = () => {
      clearTimeout(timer);
      const identity = window.google?.accounts?.id;
      if (identity) resolve(identity); else fail();
    };
    document.head.append(script);
  });
  return load;
}
