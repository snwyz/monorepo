import { act, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const importForm = vi.fn();
const form = { default: () => <input aria-label="测试邮箱" /> };

beforeEach(() => {
  vi.resetModules();
  importForm.mockReset().mockResolvedValue(form);
  vi.doMock("./account-login-form", () => importForm());
  vi.useFakeTimers();
  vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
  vi.stubGlobal("requestIdleCallback", vi.fn(() => 1));
  vi.stubGlobal("cancelIdleCallback", vi.fn());
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
  HTMLDialogElement.prototype.close = vi.fn();
});

it("等待页面 load 和空闲，点击复用预取请求，缓存命中时直接渲染", async () => {
  const loader = await import("./login-form-loader");
  vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
  loader.scheduleLoginFormPreload();
  vi.advanceTimersByTime(2000);
  expect(requestIdleCallback).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("load"));
  vi.advanceTimersByTime(999);
  expect(requestIdleCallback).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(importForm).not.toHaveBeenCalled();
  vi.mocked(requestIdleCallback).mock.calls[0][0]({ didTimeout: false, timeRemaining: () => 20 });
  const pending = loader.loadLoginForm();
  expect(loader.loadLoginForm()).toBe(pending);
  await pending;
  expect(importForm).toHaveBeenCalledTimes(1);
  const { AccountLoginDialog } = await import("./account-login-dialog");
  render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={vi.fn()} />);
  expect(screen.getByLabelText("测试邮箱")).toBeVisible();
  expect(screen.queryByRole("status")).toBeNull();
});

it("点击先到时不等空闲，200ms 才显示动画，关闭后完成加载也不重开", async () => {
  const { AccountLoginDialog } = await import("./account-login-dialog");
  const loader = await import("./login-form-loader");
  const { resolve, promise } = Promise.withResolvers<typeof form>();
  importForm.mockReturnValueOnce(promise);
  const view = render(<AccountLoginDialog onClose={vi.fn()} onAuthenticated={vi.fn()} />);
  expect(loader.scheduleLoginFormPreload()).toBeUndefined();
  const pending = loader.loadLoginForm();
  const spinner = () => view.container.querySelector('[data-slot="spinner"]');
  act(() => vi.advanceTimersByTime(199));
  expect(spinner()).toBeNull();
  act(() => vi.advanceTimersByTime(1));
  expect(spinner()).toBeVisible();
  view.unmount();
  resolve(form);
  await pending;
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("取消排队中的空闲任务，不在慢网、省流量或隐藏页预取", async () => {
  const { scheduleLoginFormPreload } = await import("./login-form-loader");
  const cancel = scheduleLoginFormPreload();
  vi.advanceTimersByTime(1000);
  cancel?.();
  expect(cancelIdleCallback).toHaveBeenCalledWith(1);
  vi.stubGlobal("navigator", { onLine: true, connection: { effectiveType: "3g" } });
  expect(scheduleLoginFormPreload()).toBeUndefined();
  vi.stubGlobal("navigator", { onLine: true, connection: { saveData: true } });
  expect(scheduleLoginFormPreload()).toBeUndefined();
  vi.stubGlobal("navigator", { onLine: true });
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  expect(scheduleLoginFormPreload()).toBeUndefined();
  expect(importForm).not.toHaveBeenCalled();
});

it("加载失败不缓存拒绝的 Promise，允许后续点击重试", async () => {
  const loader = await import("./login-form-loader");
  importForm.mockRejectedValueOnce(new Error("离线"));
  const first = loader.loadLoginForm();
  await expect(first).rejects.toThrow();
  expect(loader.cachedLoginForm()).toBeUndefined();
  vi.doMock("./account-login-form", () => importForm());
  const retry = loader.loadLoginForm();
  expect(retry).not.toBe(first);
  await expect(retry).resolves.toHaveProperty("default");
  expect(importForm).toHaveBeenCalledTimes(2);
});
