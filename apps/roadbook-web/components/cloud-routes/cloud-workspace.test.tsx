import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useSharedRoute } from "./route-editor";
import CloudWorkspace from "./cloud-workspace";
const state = vi.hoisted(() => ({
  preview: vi.fn(), refresh: vi.fn(), account: null as null | {id:string}, showLogin: vi.fn(), calculate: vi.fn(), fork: vi.fn(), save: vi.fn(),
  content: { name:"川西", provider:"amap", strategy:"highway", controlPoints:[
    { id:"a", name:"成都", address:"成都", latitude:30, longitude:104 },
    { id:"b", name:"康定", address:"康定", latitude:31, longitude:105 }],
    scope:"one-way" },
}));
vi.mock("@/components/identity-access/account-entry", () => ({ useAccountAccess: () => state }));
vi.mock("@/infrastructure/route-plan/cloud-routes", () => ({ cloudClient: () => state }));
const workspace = { adapter: { calculateRoute: state.calculate }, mapProvider: "amap", setMapProvider: vi.fn() };
function Harness() {
  const access = useSharedRoute("aB_0-zXY1234567890cdeQ", workspace as unknown as Parameters<typeof useSharedRoute>[1]);
  return <CloudWorkspace access={access} />;
}
beforeEach(() => {
  state.showLogin.mockClear();
  state.account = null;
  state.preview.mockReset().mockResolvedValue({ content:state.content, version:3, allowFork:true });
  state.fork.mockReset().mockResolvedValue({id:"new",version:1});
  state.calculate.mockReset().mockResolvedValue({ scope:"one-way", legs:[], durationMinutes:70, distanceMeters:62000 });
});
it("显示光轨背景、分享者署名和总时长、路段时长，登录者不会替代分享者", async () => {
  state.account = {id:"viewer"};
  state.preview.mockResolvedValueOnce({ content:{ ...state.content, scope:"round-trip", legTravelModes:{"a:b":"cycling", "b:a":"walking"} }, version:3, allowFork:true, sharerAlias:"旅行者 A7D302" });
  state.calculate.mockResolvedValueOnce({ scope:"round-trip", durationMinutes:321, distanceMeters:62000,
    legs:[
      {durationMinutes:114, distanceMeters:28500, path:state.content.controlPoints},
      {durationMinutes:207, distanceMeters:33500, path:[state.content.controlPoints[1], {latitude:30,longitude:105}, state.content.controlPoints[0]]},
    ] });
  render(<Harness />);
  await screen.findByRole("heading", {name:"川西"});
  expect(screen.getByText("旅行者 A7D302")).toBeInTheDocument();
  expect(screen.queryByText("viewer")).toBeNull();
  await screen.findByText("约 5 小时 21 分钟");
  const poster = screen.getByRole("region", {name:"分享路线"}).querySelector("img");
  expect(poster).toHaveAttribute("src", "/shared-route-mobius.webp");
  expect(poster).toHaveAttribute("alt", "");
  expect(poster).toHaveAttribute("width", "576");
  expect(poster).toHaveAttribute("height", "256");
  expect(screen.getByText("62.0 公里")).toBeInTheDocument();
  expect(screen.getByRole("button", {name:"返回地图"})).toBeInTheDocument();
  expect(screen.getByRole("region", {name:"沿途地点"})).toBeInTheDocument();
  expect(screen.getByText("28.5 公里 · 1 小时 54 分钟")).toBeInTheDocument();
  expect(screen.getByLabelText("骑行")).toBeInTheDocument();
  expect(screen.getByLabelText("步行")).toBeInTheDocument();
  expect(screen.getByText("返程")).toBeInTheDocument();
  expect(screen.getByText("33.5 公里 · 3 小时 27 分钟")).toBeInTheDocument();
});
it("游客直接查看和算路，点击保存才登录，登录后只保存一次", async () => {
  const view = render(<Harness />);
  await screen.findByText(/62\.0 公里/);
  expect(screen.queryByText("Roadbook")).toBeNull();
  expect(screen.getByText("起")).toBeInTheDocument();
  expect(screen.getByText("终")).toBeInTheDocument();
  expect(screen.queryByText(/旅行者/)).toBeNull();
  expect(document.querySelector('img[src$=".gif"]')).toBeNull();
  expect(state.calculate.mock.calls[0][5]).toBe("aB_0-zXY1234567890cdeQ");
  expect(state.showLogin).not.toHaveBeenCalled();
  expect(state.fork).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("保存到我的路线"));
  expect(state.showLogin).toHaveBeenCalledTimes(1);
  expect(state.fork).not.toHaveBeenCalled();
  state.account = {id:"user"};
  act(() => {
    state.showLogin.mock.calls[0][2].resume("user");
    view.rerender(<Harness />);
  });
  await waitFor(() => expect(location.search).toBe("?plan=new"));
  expect(state.fork).toHaveBeenCalledTimes(1);
  window.history.replaceState(null, "", "/");
});
it("取消登录或普通会话刷新不会代为保存", async () => {
  const view = render(<Harness />);
  fireEvent.click(await screen.findByText("保存到我的路线"));
  state.account = {id:"other"};
  view.rerender(<Harness />);
  await screen.findByText("川西");
  expect(state.fork).not.toHaveBeenCalled();
});
it("登录期间撤销则不保存", async () => {
  const view = render(<Harness />);
  fireEvent.click(await screen.findByText("保存到我的路线"));
  state.preview.mockRejectedValueOnce({status:404});
  state.account = {id:"user"};
  act(() => {
    state.showLogin.mock.calls[0][2].resume("user");
    view.rerender(<Harness />);
  });
  await screen.findByText("分享路线不可用");
  expect(state.fork).not.toHaveBeenCalled();
});
it("仅查看链接禁止保存，换号后清空原快照并重新核验", async () => {
  state.account = {id:"a"};
  state.preview.mockResolvedValueOnce({content:state.content, version:3, allowFork:false});
  const view = render(<Harness />);
  await screen.findByText("川西");
  expect(screen.queryByText("保存到我的路线")).toBeNull();
  state.preview.mockRejectedValueOnce({status:404});
  state.account = {id:"b"};
  view.rerender(<Harness />);
  expect(screen.queryByText("川西")).toBeNull();
  await screen.findByText("分享路线不可用");
  expect(state.fork).not.toHaveBeenCalled();
});
it("退出登录后按链接重新校验并显示只读路线", async () => {
  state.account = {id:"a"};
  const view = render(<Harness />);
  await screen.findByText("川西");
  state.account = null;
  view.rerender(<Harness />);
  expect(screen.queryByText("川西")).toBeNull();
  await screen.findByText("川西");
  expect(state.fork).not.toHaveBeenCalled();
});
