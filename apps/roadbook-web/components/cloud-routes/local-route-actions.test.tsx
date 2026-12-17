import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccountRouteLibrary } from "@/application/route-plan/account-route-library";
import { authBrowserClient } from "@/infrastructure/identity-access/auth-browser-client";
import { cloudClient } from "@/infrastructure/route-plan/cloud-routes";
import { createRoutePlan } from "@/domain/route-planning/model";
import LocalRouteActions from "./local-route-actions";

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
function ui(consent: boolean, onAdopt = vi.fn()) {
  return <LocalRouteActions library={library} plan={plan} provider="tencent" includeReturn
    action="share" consent={consent} onAdopt={onAdopt} onClose={vi.fn()} onRestore={vi.fn()} />;
}
beforeEach(() => {
  request.mockReset();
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

it("原有草稿分享前先取得确认，取消不会上传", async () => {
  const adopt = vi.fn();
  render(ui(true, adopt));
  expect(screen.queryByText("保存到云端")).toBeNull();
  click("仅保留在本机");
  expect(adopt).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it("同步白名单快照后等待确认生成固定版本链接", async () => {
  library.register(createRoutePlan(plan.id), "tencent");
  request.mockResolvedValueOnce(response({ id: "remote", version: 1 }))
    .mockResolvedValueOnce(response({ shares: [], before: null }));
  render(ui(false));
  await screen.findByText("生成分享链接");
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  const [url, init] = request.mock.calls[0];
  expect(url).toBe("/api/route-plans");
  expect(new Headers(init?.headers).get("X-Route-Actor")).toBe("owner");
  expect(JSON.parse(String(init?.body)).content).toEqual({
    name: plan.name, strategy: "highway", scope: "round-trip", provider: "tencent",
    controlPoints: [{ ...plan.controlPoints[0], longitude: 101.123457 }, plan.controlPoints[1]], legTravelModes: plan.legTravelModes,
  });
  request.mockResolvedValueOnce(response({ id: "remote", version: 1, token: "b".repeat(64), shareId: "s" }))
    .mockResolvedValueOnce(response({ shares: [], before: null }));
  fireEvent.click(screen.getByRole("checkbox"));
  click("生成分享链接");
  expect(await screen.findByLabelText("分享链接")).toHaveValue(location.origin + "/?r=" + "b".repeat(64));
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toEqual({ baseVersion: 1, allowFork: false });
});

it("断网时禁止生成链接，重试沿用同一幂等键", async () => {
  library.register(createRoutePlan(plan.id), "tencent");
  request.mockRejectedValueOnce(new TypeError("网络中断"))
    .mockResolvedValueOnce(response({ id: "remote", version: 1 })).mockResolvedValueOnce(response({ shares: [], before: null }));
  render(ui(false));
  await screen.findByText("重试同步");
  expect(request).toHaveBeenCalledTimes(1);
  click("重试同步");
  await screen.findByText("生成分享链接");
  const keys = request.mock.calls.slice(0, 2).map(([, opts]) => new Headers(opts?.headers).get("Idempotency-Key"));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toEqual(keys[0]);
});
