import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountLoginDialog } from "./account-login-dialog";
import { authBrowserClient, LoginRequestError } from "@/infrastructure/identity-access/auth-browser-client";

vi.mock("./google-login-control", () => ({ GoogleLoginControl: ({ onCredential }: { onCredential: (credential: string) => void }) => <button onClick={() => onCredential("google-token")}>Google 测试入口</button> }));
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) { this.setAttribute("open", ""); });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) { this.removeAttribute("open"); });
  vi.spyOn(authBrowserClient, "context").mockResolvedValue({ csrf: "csrf", nonce: "nonce", googleClientId: "client", emailEnabled: true });
  vi.spyOn(authBrowserClient, "send").mockResolvedValue({ challengeId: "challenge", expiresAt: Date.now() + 300000, resendAt: Date.now() + 60000, deliveryStatus: "sent" });
});
afterEach(() => vi.restoreAllMocks());
describe("真实登录面板交互", () => {
  it("邮箱验证成功只回传账号，不显示成功页或提示", async () => {
    const account = { id: "user", displayName: "旅行者" };
    vi.spyOn(authBrowserClient, "verify").mockResolvedValue({ account });
    const complete = vi.fn();
    render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={complete} />);
    fireEvent.change(screen.getByLabelText("邮箱地址"), { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "获取验证码" }));
    const code = await screen.findByLabelText("邮箱验证码");
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /^登录$/ }));
    await waitFor(() => expect(complete).toHaveBeenCalledWith(account));
    expect(screen.queryByText("登录成功")).not.toBeInTheDocument();
    expect(authBrowserClient.verify).toHaveBeenCalledWith("challenge", "123456", "csrf", expect.any(AbortSignal));
  });
  it("验证码失败保留输入页并展示服务端错误", async () => {
    vi.spyOn(authBrowserClient, "verify").mockRejectedValue(new LoginRequestError("invalid-code", "验证码不正确，请检查后再试。"));
    const complete = vi.fn();
    render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={complete} />);
    fireEvent.change(screen.getByLabelText("邮箱地址"), { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "获取验证码" }));
    fireEvent.change(await screen.findByLabelText("邮箱验证码"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /^登录$/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("验证码不正确");
    expect(complete).not.toHaveBeenCalled();
  });
  it("关闭后迟到的 Google 结果不会更新页面", async () => {
    let resolve!: (value: { account: { id: string; displayName: string } }) => void;
    vi.spyOn(authBrowserClient, "google").mockImplementation(() => new Promise(done => { resolve = done; }));
    const complete = vi.fn();
    const view = render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={complete} />);
    await waitFor(() => expect(authBrowserClient.context).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Google 测试入口"));
    await waitFor(() => expect(authBrowserClient.google).toHaveBeenCalled());
    view.unmount();
    await act(async () => resolve({ account: { id: "user", displayName: "name" } }));
    expect(complete).not.toHaveBeenCalled();
  });
  it("发送结果未知时不声称邮件已送达", async () => {
    vi.mocked(authBrowserClient.send).mockResolvedValue({ challengeId: "challenge", expiresAt: Date.now() + 300000, resendAt: Date.now() + 60000, deliveryStatus: "unknown" });
    render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("邮箱地址"), { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "获取验证码" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("发送结果尚未确认");
    expect(screen.getByLabelText("邮箱验证码")).toBeEnabled();
    expect(screen.queryByText("验证码已发送至")).not.toBeInTheDocument();
  });
});
