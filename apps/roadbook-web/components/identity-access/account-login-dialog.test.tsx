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
  it("从云端操作进入时仅提供邮箱验证码与 Google，保留上传提示", async () => {
    const notice = "登录后将上传当前路线";
    render(<AccountLoginDialog notice={notice} onClose={vi.fn()} onAuthenticated={vi.fn()} />);
    await waitFor(() => expect(authBrowserClient.context).toHaveBeenCalled());
    expect(screen.getByText(notice)).toBeVisible();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.queryByText(/密码|注册|创建账户/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("邮箱验证码")).toBeVisible();
    expect(await screen.findByText("Google 测试入口")).toBeVisible();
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
    expect(authBrowserClient.send).toHaveBeenCalledWith("a@example.com", "csrf", expect.any(AbortSignal));
    const code = await screen.findByLabelText("邮箱验证码");
    expect(code).toHaveFocus();
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    await waitFor(() => expect(complete).toHaveBeenCalledWith(account));
    expect(screen.queryByText("登录成功")).not.toBeInTheDocument();
    expect(authBrowserClient.verify).toHaveBeenCalledWith("challenge", "123456", "csrf", expect.any(AbortSignal));
  });
  it("Google 第三方邮箱补验时带回原凭证和同一浏览器的挑战", async () => {
    const account = { id: "user", displayName: "旅行者" };
    const google = vi.spyOn(authBrowserClient, "google")
      .mockRejectedValueOnce(new LoginRequestError("google-email-required", "请验证 Google 邮箱"))
      .mockResolvedValueOnce({ account });
    const complete = vi.fn();
    render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={complete} />);
    fireEvent.click(await screen.findByText("Google 测试入口"));
    await screen.findByText("请验证 Google 邮箱");
    fireEvent.change(screen.getByLabelText("邮箱"), { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "获取验证码" }));
    await screen.findByText("验证码已发送，请查收邮件。");
    fireEvent.change(screen.getByLabelText("邮箱验证码"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    await waitFor(() => expect(complete).toHaveBeenCalledWith(account));
    expect(google).toHaveBeenLastCalledWith("google-token", "csrf", expect.any(AbortSignal), { challengeId: "challenge", code: "123456" });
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
  it("邮件服务关闭时仍能通过 Google 登录", async () => {
    vi.mocked(authBrowserClient.context).mockResolvedValue({ csrf: "csrf", nonce: "nonce", googleClientId: "client", emailEnabled: false });
    const account = { id: "google-user", displayName: "旅行者" };
    vi.spyOn(authBrowserClient, "google").mockResolvedValue({ account });
    const complete = vi.fn();
    render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={complete} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "获取验证码" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "登录" })).toBeDisabled();
    fireEvent.click(screen.getByText("Google 测试入口"));
    await waitFor(() => expect(complete).toHaveBeenCalledWith(account));
    expect(authBrowserClient.send).not.toHaveBeenCalled();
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

describe("邮箱联想交互", () => {
  it("邮箱过滤直接输入和粘贴的汉字，保留原有大小写和符号", async () => {
    render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={vi.fn()} />);
    const field = await screen.findByRole("combobox", { name: "邮箱" });
    fireEvent.input(field, { target: { value: "中文𠮷" } });
    expect(field).toHaveValue("");
    fireEvent.input(field, { inputType: "insertFromPaste", target: { value: "林Lin+旅途@例example.com" } });
    expect(field).toHaveValue("Lin+@example.com");
  });

  it("选词结束后丢弃汉字，按原有前缀继续联想", async () => {
    render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={vi.fn()} />);
    const field = await screen.findByRole("combobox", { name: "邮箱" });
    fireEvent.change(field, { target: { value: "lin" } });
    fireEvent.compositionStart(field);
    fireEvent.input(field, { target: { value: "linzhong" } });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.input(field, { target: { value: "lin中" } });
    fireEvent.compositionEnd(field, { data: "中" });
    expect(field).toHaveValue("lin");
    expect(screen.getAllByRole("option")[0]).toHaveAccessibleName("lin@gmail.com");
    expect(authBrowserClient.send).not.toHaveBeenCalled();
  });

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
