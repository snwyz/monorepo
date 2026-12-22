import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccountRouteLibrary } from "@/application/route-plan/account-route-library";
import { authBrowserClient } from "@/infrastructure/identity-access/auth-browser-client";
import { cloudClient } from "@/infrastructure/route-plan/cloud-routes";
import { createRoutePlan } from "@/domain/route-planning/model";
import RouteShareDialog from "./route-share-dialog";
import { appToast } from "@/components/ui/toast-store";

const plan = {
  ...createRoutePlan("local"), name: "小环线", controlPoints: [
    { id: "p1", name: "甲", address: "起点", latitude: 31, longitude: 101.12345678 },
    { id: "p2", name: "乙", address: "终点", latitude: 32, longitude: 102 },
  ], legTravelModes: { "p1:p2": "walking", "p2:p1": "cycling" } as const,
  thumbnail: { mapProvider: "amap" as const, inputIdentity: "private", paths: [] },
};
const request = vi.fn<typeof fetch>();
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const response = (body: object) => Response.json(body);
let library: AccountRouteLibrary;
let stop: () => void;
const close = vi.fn();
function ui() {
  return <RouteShareDialog library={library} plan={plan} provider="tencent" includeReturn
    route={null} onLogin={vi.fn()} onClose={close} />;
}
beforeEach(() => {
  request.mockReset();
  close.mockReset();
  vi.spyOn(appToast, "success");
  vi.stubGlobal("fetch", request);
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) { this.open = false; });
  vi.spyOn(authBrowserClient, "context").mockResolvedValue({ csrf: "csrf", nonce: "nonce", googleClientId: "client", emailEnabled: true });
  const api = cloudClient("owner", null);
  vi.spyOn(api, "list").mockResolvedValue({ plans: [], before: null });
  library = new AccountRouteLibrary("owner", api);
  stop = library.start();
});
afterEach(() => { stop(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("打开和关闭预览不请求分享链接、不复制或提示成功", () => {
  library.register(plan, "tencent");
  request.mockReturnValueOnce(new Promise<Response>(() => {}));
  render(ui());
  expect(screen.getByRole("dialog", {name:"分享路线"})).toBeInTheDocument();
  expect(screen.getByRole("heading", {name:"小环线"})).toBeInTheDocument();
  expect(screen.getByText("共 2 站")).toBeInTheDocument();
  click("关闭分享弹窗");
  expect(close).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
  expect(appToast.success).not.toHaveBeenCalled();
  expect(screen.queryByText("开启自动同步")).toBeNull();
});

it("点击复制才同步白名单快照，剪贴板写入成功后才提示并关闭", async () => {
  library.register(plan, "tencent");
  request.mockResolvedValueOnce(response({ id: "remote", version: 1 }))
    .mockResolvedValueOnce(response({ id:"remote", version:1, token:"bB_0-zXY1234567890cdeQ", shareId:"s" }));
  let finish!: () => void;
  const writeText = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(ui());
  expect(writeText).not.toHaveBeenCalled();
  click("复制链接");
  const copying = screen.getByRole("button", { name: "正在复制…" });
  expect(copying).toBeDisabled();
  expect(copying.querySelector('[data-slot="spinner"]')).toHaveAttribute("data-size", "sm");
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(location.origin + "/s/" + "bB_0-zXY1234567890cdeQ"));
  expect(appToast.success).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  finish();
  await waitFor(() => expect(appToast.success).toHaveBeenCalledTimes(1));
  expect(close).toHaveBeenCalledOnce();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  const [url, init] = request.mock.calls[0];
  expect(url).toBe("/api/route-plans");
  expect(new Headers(init?.headers).get("X-Route-Actor")).toBe("owner");
  expect(JSON.parse(String(init?.body)).content).toEqual({
    name: plan.name, strategy: "highway", scope: "round-trip", provider: "tencent",
    controlPoints: [{ ...plan.controlPoints[0], longitude: 101.123457 }, plan.controlPoints[1]], legTravelModes: plan.legTravelModes,
  });
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({ baseVersion: 1, allowFork: true });
});

it("断网时禁止生成链接，重试沿用同一幂等键", async () => {
  library.register(plan, "tencent");
  request.mockRejectedValueOnce(new TypeError("网络中断"))
    .mockResolvedValueOnce(response({ id: "remote", version: 1 })).mockResolvedValueOnce(response({ id:"remote", version:1, token:"bB_0-zXY1234567890cdeQ", shareId:"s" }));
  render(ui());
  click("复制链接");
  await screen.findByRole("alert");
  expect(request).toHaveBeenCalledTimes(1);
  click("复制链接");
  expect(await screen.findByRole("textbox", { name: "分享链接" })).toHaveValue(location.origin + "/s/" + "bB_0-zXY1234567890cdeQ");
  const keys = request.mock.calls.slice(0, 2).map(([, opts]) => new Headers(opts?.headers).get("Idempotency-Key"));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toEqual(keys[0]);
});

it("手机不调用系统分享，复制被拒绝后可手动复制或重试原链接", async () => {
  library.register(plan, "tencent");
  const writeText = vi.fn().mockRejectedValueOnce(new Error("拒绝")).mockResolvedValue(undefined);
  const share = vi.fn();
  vi.stubGlobal("navigator", { share, clipboard: { writeText } });
  request.mockResolvedValueOnce(response({id:"remote", version:1}))
    .mockResolvedValueOnce(response({id:"remote", version:1, token:"aB_0-zXY1234567890cdeQ", shareId:"s"}));
  render(ui());
  click("复制链接");
  const url = location.origin + "/s/" + "aB_0-zXY1234567890cdeQ";
  expect(await screen.findByRole("textbox", { name:"分享链接" })).toHaveValue(url);
  expect(appToast.success).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  click("复制链接");
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledTimes(2);
  expect(writeText).toHaveBeenCalledTimes(2);
  expect(writeText).toHaveBeenLastCalledWith(url);
  expect(share).not.toHaveBeenCalled();
});

it("同步中关闭弹窗不会继续创建链接", async () => {
  library.register(plan, "tencent");
  request.mockResolvedValueOnce(response({id:"remote", version:1}));
  const view = render(ui());
  click("复制链接");
  view.unmount();
  await waitFor(() => expect(library.bound(plan.id)).toBe(true));
  expect(request).toHaveBeenCalledTimes(1);
  expect(appToast.success).not.toHaveBeenCalled();
});

it("支持异步剪贴板的浏览器在点击当下提交文本，分享请求失败时不提示成功", async () => {
  library.register(plan, "tencent");
  const write = vi.fn(async ([item]: {text: Promise<Blob>}[]) => { await item.text; });
  vi.stubGlobal("ClipboardItem", class {
    text: Promise<Blob>;
    constructor(data: { "text/plain": Promise<Blob> }) { this.text = data["text/plain"]; }
  });
  vi.stubGlobal("navigator", { clipboard: { write } });
  request.mockResolvedValueOnce(response({id:"remote", version:1})).mockResolvedValueOnce(response({token:"无效"}));
  render(ui());
  click("复制链接");
  expect(write).toHaveBeenCalledOnce();
  expect(await screen.findByRole("alert")).toHaveTextContent("未获取到分享链接");
  expect(appToast.success).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it("未登录时先预览，主动复制才要求登录", () => {
  const login = vi.fn();
  render(<RouteShareDialog plan={plan} route={null} includeReturn provider="amap"
    onClose={close} onLogin={login} />);
  expect(screen.getByRole("dialog", {name:"分享路线"})).toBeInTheDocument();
  expect(login).not.toHaveBeenCalled();
  click("复制链接");
  expect(login).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
  expect(appToast.success).not.toHaveBeenCalled();
});
