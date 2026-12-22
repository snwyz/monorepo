import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { authBrowserClient } from "@/infrastructure/identity-access/auth-browser-client";
import { AccountAccessProvider, AccountEntry } from "./account-entry";
import * as loginFormLoader from "./login-form-loader";

afterEach(() => vi.restoreAllMocks());

it("游客双入口只排一次预取，不提前访问认证上下文，点击取消空闲任务", async () => {
  const cancel = vi.fn();
  const schedule = vi.spyOn(loginFormLoader, "scheduleLoginFormPreload").mockReturnValue(cancel);
  vi.spyOn(authBrowserClient, "session").mockResolvedValue({ account: null });
  const context = vi.spyOn(authBrowserClient, "context");
  render(<AccountAccessProvider>
    <AccountEntry placement="toolbar" />
    <AccountEntry placement="mobile" />
  </AccountAccessProvider>);
  expect(schedule).not.toHaveBeenCalled();
  await waitFor(() => expect(schedule).toHaveBeenCalledTimes(1));
  expect(context).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole("button", { name: "登录账号" })[0]);
  expect(cancel).toHaveBeenCalledTimes(1);
});

it("桌面和手机入口共享会话，仅桌面展示路线头像，退出后同步复原", async () => {
  const schedule = vi.spyOn(loginFormLoader, "scheduleLoginFormPreload").mockReturnValue(undefined);
  const session = vi.spyOn(authBrowserClient, "session").mockResolvedValue({
    account: { id: "sample", displayName: "旅行者" },
  });
  vi.spyOn(authBrowserClient, "context").mockResolvedValue({
    csrf: "test", nonce: "test", emailEnabled: true, googleClientId: null,
  });
  const logout = vi.spyOn(authBrowserClient, "logout").mockResolvedValue({ account: null });
  render(
    <AccountAccessProvider>
      <AccountEntry placement="toolbar" />
      <AccountEntry placement="mobile" />
    </AccountAccessProvider>,
  );

  const [desktop, mobile] = await screen.findAllByRole("button", { name: "账号：旅行者" });
  expect(session).toHaveBeenCalledTimes(1);
  expect(schedule).not.toHaveBeenCalled();
  expect(desktop).toHaveTextContent("旅行者");
  expect(desktop.querySelector("svg circle")).toBeTruthy();
  expect(mobile.querySelectorAll("svg")).toHaveLength(1);
  expect(mobile).toHaveTextContent("旅行者");
  fireEvent.click(desktop);
  expect(screen.getByRole("dialog", { name: "账号信息" })).toHaveTextContent(/^旅行者$/);
  fireEvent.keyDown(screen.getByRole("button", { name: "退出登录" }), { key: "Escape" });
  await waitFor(() => expect(desktop).toHaveFocus());
  expect(desktop).toHaveAttribute("aria-expanded", "false");

  fireEvent.click(mobile);
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  expect(await screen.findAllByRole("button", { name: "登录账号" })).toHaveLength(2);
  expect(logout).toHaveBeenCalledTimes(1);
});

it("长昵称保留完整可访问名称，面板只展示昵称、脱敏邮箱和退出操作", async () => {
  const displayName = "一个热爱自驾的旅行者";
  const maskedEmail = "ya•••@example.com";
  vi.spyOn(authBrowserClient, "session").mockResolvedValue({
    account: { id: "long-name", displayName, maskedEmail },
  });
  render(<AccountAccessProvider><AccountEntry placement="toolbar" /></AccountAccessProvider>);
  const trigger = await screen.findByRole("button", { name: `账号：${displayName}` });
  expect(trigger).toHaveAttribute("title", `账号：${displayName}`);
  fireEvent.click(trigger);
  const panel = screen.getByRole("dialog", { name: "账号信息" });
  expect(panel).toHaveTextContent(displayName);
  expect(panel).toHaveTextContent(maskedEmail);
  expect(panel.querySelectorAll("svg")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "退出登录" })).toHaveAttribute("title", "退出登录");
});
