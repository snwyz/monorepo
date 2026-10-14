import { describe, expect, it } from "vitest";
import { createIdentityCryptography } from "../infrastructure/cryptography";
import { issueBrowserContext, validBrowserContext, requireCsrf, requireSameOrigin, readAuthBody, readCookie } from "./http-security";
const crypto = createIdentityCryptography("1".repeat(64), "2".repeat(64));
describe("登录 HTTP 边界", () => {
  it("上下文防篡改与过期，CSRF 必须匹配浏览器上下文", () => {
    const context = issueBrowserContext(crypto);
    expect(validBrowserContext(context, crypto)).toBe(true);
    expect(validBrowserContext(context + "x", crypto)).toBe(false);
    expect(validBrowserContext(context, crypto, Date.now() + 600001)).toBe(false);
    expect(() => requireCsrf(new Request("https://qqmap.app"), context, crypto)).toThrow();
    expect(() => requireCsrf(new Request("https://qqmap.app", { headers: { "x-auth-csrf": crypto.digest("csrf", context) } }), context, crypto)).not.toThrow();
  });
  it("拒绝跨站来源与重复 Cookie", () => {
    expect(() => requireSameOrigin(new Request("https://qqmap.app", { headers: { Origin: "https://attacker.example" } }), "https://qqmap.app")).toThrow();
    expect(readCookie(new Request("https://qqmap.app", { headers: { cookie: "rb_login=a; rb_login=b" } }), "rb_login")).toBe("");
  });
  it("请求体有真实字节上限，不信任 Content-Length", async () => {
    const make = (body: string) => new Request("https://qqmap.app", { method: "POST", headers: { "Content-Type": "application/json" }, body });
    await expect(readAuthBody(make(JSON.stringify({ code: "123456" })))).resolves.toEqual({ code: "123456" });
    await expect(readAuthBody(make(JSON.stringify({ email: "a".repeat(13000) })))).rejects.toThrow();
    await expect(readAuthBody(make("[]"))).rejects.toThrow();
  });

});
