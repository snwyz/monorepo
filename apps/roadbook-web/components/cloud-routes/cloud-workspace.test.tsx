import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  const access = useSharedRoute("a".repeat(64), workspace as unknown as Parameters<typeof useSharedRoute>[1]);
  return <CloudWorkspace access={access} />;
}
beforeEach(() => {
  state.account = null;
  state.preview.mockReset().mockResolvedValue({ content:state.content, version:3, allowFork:true });
  state.fork.mockReset().mockResolvedValue({id:"new",version:1});
  state.calculate.mockReset().mockResolvedValue({ scope:"one-way", legs:[], durationMinutes:70, distanceMeters:62000 });
});
it("匿名只看邀请，登录后仅查看，明确保存一次才打开副本", async () => {
  const view = render(<Harness />);
  fireEvent.click(screen.getByText("登录后查看"));
  expect(state.showLogin).toHaveBeenCalled();
  expect(state.preview).not.toHaveBeenCalled();
  expect(state.calculate).not.toHaveBeenCalled();
  expect(screen.queryByText("川西")).toBeNull();
  state.account = {id:"user"};
  view.rerender(<Harness />);
  await screen.findByText(/62\.0 公里/);
  expect(state.calculate.mock.calls[0][5]).toBe("a".repeat(64));
  expect(state.fork).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("保存到我的路线"));
  await waitFor(() => expect(location.search).toBe("?plan=new"));
  expect(state.fork).toHaveBeenCalledTimes(1);
  window.history.replaceState(null, "", "/");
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
it("失权时立即清除地图任务", async () => {
  state.account = {id:"a"};
  const view = render(<Harness />);
  await screen.findByText("川西");
  state.account = null;
  view.rerender(<Harness />);
  expect(screen.queryByText("川西")).toBeNull();
  expect(screen.getByText("登录后查看")).toBeInTheDocument();
});
