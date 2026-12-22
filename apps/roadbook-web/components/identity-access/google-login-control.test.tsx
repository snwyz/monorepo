import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadGoogleIdentity } from "@/infrastructure/identity-access/google-browser-client";
import { GoogleLoginControl } from "./google-login-control";

vi.mock("@/infrastructure/identity-access/google-browser-client", () => ({ loadGoogleIdentity: vi.fn() }));
const load = vi.mocked(loadGoogleIdentity);
const panel = <GoogleLoginControl context={{ googleClientId: "client", csrf: "test", nonce: "test", emailEnabled: true }} onCredential={vi.fn()} />;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); load.mockReset(); });

it("首次网络失败后恢复官方按钮，One Tap 受限时仍可点击", async () => {
  const renderButton = vi.fn();
  load.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({
    initialize: vi.fn(), renderButton, prompt() { throw new Error(); }, cancel: vi.fn(), disableAutoSelect: vi.fn(),
  });
  render(panel);
  expect(screen.getByRole("status")).toHaveAccessibleName("正在准备 Google 登录");
  expect(screen.getByRole("status").querySelector('[data-slot="spinner"]')).toHaveAttribute("data-size", "sm");
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  expect(renderButton).toHaveBeenCalledOnce();
  expect(renderButton).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({ type: "icon", shape: "circle" }));
  expect(screen.queryByText("Google")).not.toBeInTheDocument();
  expect(screen.queryByRole("status")).toBeNull();
});
it("关闭后不重新加载脚本", async () => {
  load.mockRejectedValue(new Error());
  const { unmount } = render(panel);
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
  unmount();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(load).toHaveBeenCalledOnce();
});
it("持续失败时只重试一次", async () => {
  load.mockRejectedValue(new Error());
  render(panel);
  await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
  expect(load).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("status").textContent).toContain("暂时无法连接");
});
