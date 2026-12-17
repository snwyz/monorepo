import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccountAccessProvider, AccountEntry } from "@/components/identity-access/account-entry";
import { authBrowserClient } from "@/infrastructure/identity-access/auth-browser-client";
import { appToast } from "@/components/ui/toast-store";
import { createRoutePlan } from "@/domain/route-planning/model";
import LocalRouteActions from "./local-route-actions";

vi.mock("@/components/identity-access/google-login-control", () => ({
  GoogleLoginControl: ({ onCredential }: { onCredential: (token: string) => void }) =>
    <button onClick={() => onCredential("token")}>测试登录</button>,
}));

const account = { id: "owner", displayName: "旅行者" };
const id = "11111111-1111-4111-8111-111111111111";
const plan = {
  ...createRoutePlan("local"),
  name: "小环线",
  controlPoints: [
    { id: "p1", name: "甲", address: "起点", latitude: 31, longitude: 101.12345678 },
    { id: "p2", name: "乙", address: "终点", latitude: 32, longitude: 102 },
  ],
  legTravelModes: { "p1:p2": "walking", "p2:p1": "cycling" } as const,
  thumbnail: { mapProvider: "amap" as const, inputIdentity: "private", paths: [] },
};
const ui = (current = plan) => <AccountAccessProvider>
  <AccountEntry placement="toolbar" />
  <LocalRouteActions plan={current} provider="tencent" includeReturn />
</AccountAccessProvider>;
const request = vi.fn<typeof fetch>();
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const login = async () => fireEvent.click(await screen.findByText("测试登录"));
const response = (body: object, status = 200) => Response.json(body, { status });

beforeEach(() => {
  request.mockReset();
  vi.stubGlobal("fetch", request);
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) { this.open = false; });
  vi.spyOn(authBrowserClient,"session").mockResolvedValue({ account: null });
  vi.spyOn(authBrowserClient,"context").mockResolvedValue({ csrf: "csrf", nonce: "nonce", googleClientId: "client", emailEnabled: true });
  vi.spyOn(authBrowserClient,"google").mockResolvedValue({ account });
  vi.spyOn(appToast,"success");
});
afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("只在本次登录成功后上传点击时的当前路线，重复分享沿用相同版本，确认后才生成链接", async () => {
  request.mockResolvedValueOnce(response({ id, version: 1 }));
  const view = render(ui());
  click("保存到云端");
  expect(await screen.findByText(/登录后将当前路线保存到云端，本机/)).toBeInTheDocument();
  expect(request).not.toHaveBeenCalled();
  view.rerender(ui({ ...plan, name: "后来修改" }));
  await login();
  await waitFor(() => expect(appToast.success).toHaveBeenCalled());
  expect(request).toHaveBeenCalledTimes(1);
  const [url, init] = request.mock.calls[0];
  expect(url).toBe("/api/route-plans");
  expect(new Headers(init?.headers).get("X-Route-Actor")).toBe(account.id);
  const { content } = JSON.parse(String(init?.body));
  expect(content).toEqual({ name: plan.name, strategy: "highway", scope: "round-trip", provider: "tencent",
    controlPoints: [{ ...plan.controlPoints[0], longitude: 101.123457 },plan.controlPoints[1]], legTravelModes: plan.legTravelModes });
  view.rerender(ui());
  request.mockResolvedValueOnce(response({ id, version: 1, content })).mockResolvedValueOnce(response({ shares: [], before: null }));
  click("分享");
  expect(await screen.findByText("生成分享链接")).toBeInTheDocument();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
  expect(request.mock.calls.map(([,opts]) => opts?.method)).toEqual(["POST","GET","GET"]);
  request.mockResolvedValueOnce(response({ id, version: 1, token: "b".repeat(64), shareId: "s" }))
    .mockResolvedValueOnce(response({ shares: [], before: null }));
  fireEvent.click(screen.getByRole("checkbox"));
  click("生成分享链接");
  expect(await screen.findByLabelText("分享链接")).toHaveValue(location.origin + "/?r=" + "b".repeat(64));
  expect(JSON.parse(String(request.mock.calls[3][1]?.body))).toEqual({ baseVersion: 1, allowFork: false });
});

it("游客点击分享后自动保存，失败不发布，重试沿用幂等键并继续分享", async () => {
  request.mockRejectedValueOnce(new TypeError("网络中断"))
    .mockResolvedValueOnce(response({ id, version: 1 })).mockResolvedValueOnce(response({ shares: [], before: null }));
  render(ui());
  click("分享");
  await login();
  expect(await screen.findByText("重试保存")).toBeInTheDocument();
  expect(request).toHaveBeenCalledTimes(1);
  click("重试保存");
  expect(await screen.findByText("生成分享链接")).toBeInTheDocument();
  const keys = request.mock.calls.slice(0,2).map(([,opts]) => new Headers(opts?.headers).get("Idempotency-Key"));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toEqual(keys[0]);
});

it("取消分享登录后，普通登录不会上传路线", async () => {
  render(ui());
  click("分享");
  fireEvent.click(await screen.findByLabelText("关闭登录"));
  click("登录账号");
  await login();
  await screen.findByLabelText("账号：旅行者");
  expect(request).not.toHaveBeenCalled();
});

it("云端版本已变化时阻止覆盖，用户可另存新路线", async () => {
  vi.mocked(authBrowserClient.session).mockResolvedValue({ account });
  request.mockResolvedValueOnce(response({ id, version: 1 }));
  const view = render(ui());
  await screen.findByLabelText("账号：旅行者");
  click("保存到云端");
  await waitFor(() => expect(appToast.success).toHaveBeenCalled());
  view.rerender(ui({ ...plan, name: "本机改名" }));
  request.mockResolvedValueOnce(response({ id, version: 2, content: { ...plan, name: "远端改名" } }));
  click("保存到云端");
  await screen.findByText("另存为新路线");
  expect(request).toHaveBeenCalledTimes(2);
  request.mockResolvedValueOnce(response({ id: crypto.randomUUID(), version: 1 }));
  click("另存为新路线");
  await waitFor(() => expect(appToast.success).toHaveBeenCalledTimes(2));
  expect(request.mock.calls[2][1]?.method).toBe("POST");
});
