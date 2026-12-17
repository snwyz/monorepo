import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import CloudWorkspace from "./cloud-workspace";
const state = vi.hoisted(() => ({
  account: null as null | {id:string}, showLogin: vi.fn(), calculate: vi.fn(), fork: vi.fn(), save: vi.fn(),
  content: { name:"川西", provider:"amap", strategy:"highway", controlPoints:[
    { id:"a", name:"成都", address:"成都", latitude:30, longitude:104 },
    { id:"b", name:"康定", address:"康定", latitude:31, longitude:105 }],
    scope:"one-way" },
}));
vi.mock("@/components/identity-access/account-entry", () => ({ useAccountAccess: () => state }));
vi.mock("@roadbook/map/web", () => ({ RouteLegCache: class { clear() {} }, AmapWebAdapter: { create: async () => ({ calculateRoute: state.calculate }) } }));
vi.mock("@/components/route-presentation/route-map", () => ({ RouteMap: ({route}: {route?: {distanceMeters:number}}) => <div>地图 {route?.distanceMeters}</div> }));
vi.mock("@/infrastructure/route-plan/cloud-routes", () => ({ cloudClient: () => ({
  preview: async () => ({ content:state.content, version:3, allowFork:true }), fork:state.fork, save:state.save,
  list: async () => ({plans:[],before:null}),
}) }));
beforeEach(() => { state.calculate.mockReset().mockResolvedValue({ scope:"one-way", legs:[], durationMinutes:70, distanceMeters:62000 }); state.account = null; state.fork.mockReset().mockResolvedValue({id:"new",version:1}); });
it("预览按分享授权算路，登录后在统一规划页打开独立副本", async () => {
  const view = render(<CloudWorkspace token={"a".repeat(64)} />);
  expect(await screen.findByText("地图 62000")).toBeInTheDocument();
  expect(screen.queryByLabelText("路线名称")).toBeNull();
  fireEvent.click(screen.getByText("登录并保存到我的路线"));
  expect(state.showLogin).toHaveBeenCalled();
  expect(state.fork).not.toHaveBeenCalled();
  state.account = {id:"user"};
  view.rerender(<CloudWorkspace token={"a".repeat(64)} />);
  await waitFor(() => expect(location.search).toBe("?plan=new"));
  expect(state.fork).toHaveBeenCalledTimes(1);
  expect(state.calculate.mock.calls[0][5]).toBe("a".repeat(64));
  window.history.replaceState(null, "", "/");
});
it("取消登录后即使其他页面登录成功也不自动创建副本", async () => {
  const view = render(<CloudWorkspace token={"b".repeat(64)} />);
  fireEvent.click(await screen.findByText("登录并保存到我的路线"));
  const cancel = state.showLogin.mock.calls.at(-1)?.[1];
  cancel();
  state.account = {id:"user"};
  view.rerender(<CloudWorkspace token={"b".repeat(64)} />);
  expect(screen.getByText("保存到我的路线")).toBeInTheDocument();
  expect(state.fork).not.toHaveBeenCalled();
});
