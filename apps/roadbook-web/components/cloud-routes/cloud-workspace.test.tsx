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
it("预览按分享授权算路，登录后按独立副本输入读取", async () => {
  const view = render(<CloudWorkspace token={"a".repeat(64)} />);
  expect(await screen.findByText("地图 62000")).toBeInTheDocument();
  expect(screen.queryByLabelText("路线名称")).toBeNull();
  fireEvent.click(screen.getByText("登录并保存到我的路线"));
  expect(state.showLogin).toHaveBeenCalled();
  expect(state.fork).not.toHaveBeenCalled();
  state.account = {id:"user"};
  view.rerender(<CloudWorkspace token={"a".repeat(64)} />);
  expect(await screen.findByLabelText("路线名称")).toHaveValue("川西");
  expect(state.fork).toHaveBeenCalledTimes(1);
  expect(await screen.findByText("地图 62000")).toBeInTheDocument();
  expect(state.calculate.mock.calls[0][5]).toBe("a".repeat(64));
  expect(state.calculate.mock.calls[1][5]).toBeUndefined();
  fireEvent.change(screen.getByLabelText("路线名称"), { target:{value:"副本"} });
  expect(state.calculate).toHaveBeenCalledTimes(2);
  expect(location.search).toBe("?cloud=1");
});
it("新建云端草稿与本机路线分离，保存失败后保留编辑内容", async () => {
  state.account = {id:"user"};
  state.save.mockRejectedValueOnce(new Error("网络中断")).mockResolvedValueOnce({id:"r",version:1});
  render(<CloudWorkspace token={null} />);
  fireEvent.click(await screen.findByText("＋ 新建云端路线"));
  fireEvent.change(screen.getByLabelText("路线名称"), { target:{value:"山路"} });
  fireEvent.click(screen.getByText("保存路线"));
  expect(await screen.findByText("网络中断")).toBeInTheDocument();
  expect(screen.getByLabelText("路线名称")).toHaveValue("山路");
  fireEvent.click(screen.getByText("保存路线"));
  await waitFor(() => expect(screen.getByText("已保存至云端")).toBeInTheDocument());
  expect(screen.getByText("历史版本")).toBeEnabled();
  expect(state.save.mock.calls.at(-1)?.[2]).toMatchObject({scope:"one-way"});
  expect(state.save.mock.calls.at(-1)?.[2]).not.toHaveProperty("route");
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
