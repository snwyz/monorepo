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
  it("从云端操作进入时，切换登录方式保留上传提示", async () => {
    const notice = "登录后将上传当前路线";
    render(<AccountLoginDialog notice={notice} onClose={vi.fn()} onAuthenticated={vi.fn()} />);
    await waitFor(() => expect(authBrowserClient.context).toHaveBeenCalled());
    expect(screen.getByText(notice)).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "密码登录" }));
    expect(screen.getByText(notice)).toBeVisible();
    expect(screen.queryByText("继续你的旅程")).not.toBeInTheDocument();
  });
  it("邮箱验证成功只回传账号，不显示成功页或提示", async () => {
    const account = { id: "user", displayName: "旅行者" };
    vi.spyOn(authBrowserClient, "verify").mockResolvedValue({ account });
    const complete = vi.fn();
    render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={complete} />);
    fireEvent.change(await screen.findByLabelText("邮箱"), { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "获取验证码" }));
    await screen.findByText("验证码已发送，请查收邮件。");
    const code = await screen.findByLabelText("邮箱验证码");
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    await waitFor(() => expect(complete).toHaveBeenCalledWith(account));
    expect(screen.queryByText("登录成功")).not.toBeInTheDocument();
    expect(authBrowserClient.verify).toHaveBeenCalledWith("challenge", "123456", "csrf", expect.any(AbortSignal));
  });
  it("验证码失败保留输入页并展示服务端错误", async () => {
    vi.spyOn(authBrowserClient, "verify").mockRejectedValue(new LoginRequestError("invalid-code", "验证码不正确，请检查后再试。"));
    const complete = vi.fn();
    render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={complete} />);
    fireEvent.change(await screen.findByLabelText("邮箱"), { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "获取验证码" }));
    await screen.findByText("验证码已发送，请查收邮件。");
    fireEvent.change(await screen.findByLabelText("邮箱验证码"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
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
    fireEvent.change(await screen.findByLabelText("邮箱"), { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "获取验证码" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("发送结果尚未确认");
    expect(screen.getByLabelText("邮箱验证码")).toBeEnabled();
    expect(screen.queryByText("验证码已发送至")).not.toBeInTheDocument();
  });
});

describe("密码与找回流程", () => {
  const email = "test@example.com";
  const password = "example-password";
  const account = { id: "user-id", displayName: "旅行者" };
  const input = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  async function open(address = email) {
    const complete = vi.fn();
    render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={complete} />);
    await waitFor(() => expect(authBrowserClient.context).toHaveBeenCalled());
    expect(screen.getByRole("radio", { name: "验证码登录" })).toBeChecked();
    input("邮箱", address);
    fireEvent.click(screen.getByRole("radio", { name: "密码登录" }));
    expect(screen.getByLabelText("邮箱")).toHaveValue(address);
    return complete;
  }
  it.each([
    ["", "邮箱"],
    ["test@example", "邮箱"],
    [email, "密码"],
  ])("邮箱为「%s」时切换到密码登录，聚焦%s", async (address, target) => {
    await open(address);
    expect(screen.getByLabelText(target)).toHaveFocus();
  });
  it("已有密码直接登录，不发信", async () => {
    vi.spyOn(authBrowserClient, "loginPassword").mockResolvedValue({ account });
    const complete = await open();
    input("密码", password);
    click("登录");
    await waitFor(() => expect(complete).toHaveBeenCalledWith(account));
    expect(authBrowserClient.send).not.toHaveBeenCalled();
  });
  it("注册必须核验两次密码，保留首次输入，专用验证码提交成功", async () => {
    vi.spyOn(authBrowserClient, "loginPassword").mockRejectedValue(new LoginRequestError("password-required", "请确认"));
    vi.spyOn(authBrowserClient, "register").mockResolvedValue({ account });
    const complete = await open();
    input("密码", password);
    click("登录");
    await screen.findByText("创建账户");
    expect(screen.getByLabelText("密码")).toHaveValue(password);
    click("获取验证码");
    await screen.findByText("验证码已发送，请查收邮件。");
    expect(authBrowserClient.send).toHaveBeenCalledWith(email, "register", "csrf", expect.any(AbortSignal));
    input("邮箱验证码", "123456");
    input("确认密码", "wrong");
    click("注册并登录");
    expect(screen.getByRole("alert")).toHaveTextContent("两次输入的密码不一致");
    expect(authBrowserClient.register).not.toHaveBeenCalled();
    input("确认密码", password);
    click("注册并登录");
    await waitFor(() => expect(complete).toHaveBeenCalledWith(account));
  });
  it("重置仅使用邮箱和一次性许可，完成后清空密码并返回登录", async () => {
    vi.spyOn(authBrowserClient, "verifyReset").mockResolvedValue({ ticket: "ticket" });
    vi.spyOn(authBrowserClient, "reset").mockResolvedValue({ reset: true });
    const complete = await open();
    click("忘记密码？");
    expect(screen.getByLabelText("邮箱")).toHaveValue(email);
    click("发送验证码");
    await screen.findByText("验证邮箱");
    expect(authBrowserClient.send).toHaveBeenCalledWith(email, "reset", "csrf", expect.any(AbortSignal));
    input("邮箱验证码", "123456");
    click("下一步");
    await screen.findByText("设置新密码");
    input("新密码", password);
    input("确认新密码", password);
    click("重置密码");
    await screen.findByText("密码已重置，请使用新密码登录。");
    expect(authBrowserClient.reset).toHaveBeenCalledWith({ challengeId: "challenge", ticket: "ticket", password, confirmation: password }, "csrf", expect.any(AbortSignal));
    expect(screen.getByLabelText("密码")).toHaveValue("");
    expect(complete).not.toHaveBeenCalled();
  });
});

describe("邮箱联想交互", () => {
  it("方向键定位、回车回填，不触发验证码或提交", async () => {
    render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={vi.fn()} />);
    const field = await screen.findByRole("combobox", { name: "邮箱" });
    fireEvent.change(field, { target: { value: "absc" } });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveAccessibleName("absc@gmail.com");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(field).toHaveAttribute("aria-activedescendant", options[1].id);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field).toHaveValue("absc@qq.com");
    expect(field).toHaveAttribute("aria-expanded", "false");
    expect(authBrowserClient.send).not.toHaveBeenCalled();
  });

  it("输入法组词时不补全，Escape 先关闭列表，再关闭弹窗", async () => {
    const close = vi.fn();
    render(<AccountLoginDialog onClose={close} onAuthenticated={vi.fn()} />);
    const field = await screen.findByRole("combobox", { name: "邮箱" });
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "absc" } });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.compositionEnd(field);
    expect(screen.getByRole("listbox")).toBeVisible();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
  });
});
