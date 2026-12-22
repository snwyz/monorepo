import type { IdentityCryptography, LoginDevice } from "../domain/ports";
import { constantTimeEqual } from "../infrastructure/cryptography";
import { cookieHeader, readCookie } from "./http-security";

function deviceLabel(agent: string) {
  const system = /iPhone|iPod/i.test(agent) ? "iPhone"
    : /iPad/i.test(agent) ? "iPad"
    : /Android/i.test(agent) ? "Android"
    : /Windows/i.test(agent) ? "Windows"
    : /Macintosh|Mac OS X/i.test(agent) ? "macOS"
    : /CrOS/i.test(agent) ? "ChromeOS"
    : /Linux/i.test(agent) ? "Linux" : "未知系统";
  const browser = /Edg(?:e|A|iOS)?\//i.test(agent) ? "Edge"
    : /Firefox\/|FxiOS\//i.test(agent) ? "Firefox"
    : /SamsungBrowser\//i.test(agent) ? "三星浏览器"
    : /OPR\//i.test(agent) ? "Opera"
    : /Chrome\/|CriOS\//i.test(agent) ? "Chrome"
    : /Safari\//i.test(agent) ? "Safari" : "未知浏览器";
  return system + " · " + browser;
}

// 仅用于归并登录记录。即使用户清除了设备标识，认证和撤销仍以会话为准。
export function loginDevice(request: Request, crypto: IdentityCryptography, secure: boolean) {
  const name = secure ? "__Host-rb_device" : "rb_device";
  const cookie = readCookie(request, name);
  const [candidate, tag] = cookie.split(".");
  const sign = (id: string) => crypto.digest("device-cookie", id);
  const id = /^[a-zA-Z0-9_-]{43}[.][a-f0-9]{64}$/.test(cookie) && constantTimeEqual(sign(candidate), tag)
    ? candidate : crypto.randomToken();
  const device: LoginDevice = {
    label: deviceLabel((request.headers.get("user-agent") ?? "").slice(0, 512)),
    hashFor: userId => crypto.digest("login-device", userId + ":" + id),
  };
  return { device, cookie: cookieHeader(name, id + "." + sign(id), 90 * 86400, secure) };
}
