import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useSharedRoute } from "./route-editor";
import { SharedRouteLoading } from "./shared-route-loading";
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
function Harness({ token = "aB_0-zXY1234567890cdeQ" }: { token?: string }) {
  const access = useSharedRoute(token, workspace as unknown as Parameters<typeof useSharedRoute>[1]);
  return <><SharedRouteLoading access={access} /><CloudWorkspace access={access} /></>;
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

it("未返回详情先显示封面，往返逐段呈现，失败可重试，失权移除所有地点", async () => {
  const content = { ...state.content, scope: "round-trip" };
  state.preview.mockResolvedValue({ content, version: 3, allowFork: true });
  let fail!: () => void;
  state.calculate.mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new Error()); }));
  render(<Harness />);
  const poster = screen.getByRole("region", {name:"分享路线"}).querySelector("img");
  expect(poster).toHaveAttribute("src", "/shared-route-mobius.webp");
  expect(screen.getByText("正在加载路线…")).toBeInTheDocument();
  await screen.findByText("正在加载轨迹… 0/2 段");
  expect(poster).toBeInTheDocument();
  act(() => state.calculate.mock.calls[0][6].onProgress([{ distanceMeters: 12000, durationMinutes: 20 }]));
  expect(screen.getByText("正在加载轨迹… 1/2 段")).toBeInTheDocument();
  expect(screen.getByText("12.0 公里 · 20 分钟")).toBeInTheDocument();
  expect(screen.queryByText("12.0 公里")).toBeNull();
  await act(async () => fail());
  state.calculate.mockImplementationOnce(() => new Promise(() => {}));
  fireEvent.click(await screen.findByText("路线计算失败，重试"));
  await waitFor(() => expect(state.calculate).toHaveBeenCalledTimes(2));
  act(() => state.calculate.mock.calls[1][6].onDenied(404));
  expect(screen.getByText("分享路线不可用")).toBeInTheDocument();
  expect(screen.queryByText("川西")).toBeNull();
});

it("网络故障后重试会重新读取详情，成功后移除居中提示", async () => {
  state.preview.mockRejectedValueOnce(new Error("断网"));
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", {name:"重试"}));
  expect(screen.getByText("正在加载路线…")).toBeInTheDocument();
  await screen.findByText("62.0 公里");
  expect(state.preview).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/正在加载/)).toBeNull();
});

it.each(["", "aB_0-zXY1234567890cdeQ"])("非法分享码或已失效链接只能返回地图", async token => {
  state.preview.mockRejectedValueOnce({ status:404 });
  render(<Harness token={token} />);
  await screen.findByText("分享路线不可用");
  expect(state.preview).toHaveBeenCalledTimes(token ? 1 : 0);
  expect(screen.queryByRole("button", {name:"重试"})).toBeNull();
  expect(screen.queryByText(/正在加载/)).toBeNull();
  expect(document.querySelector('img[src*="shared-route-mobius"]')).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"返回地图"}));
  expect(window.location.pathname).toBe("/");
});

it("服务端要求等待时显示倒计时，到期才允许再次读取", async () => {
  vi.useFakeTimers();
  try {
    state.preview.mockRejectedValueOnce({ status:429, retryAt:Date.now() + 2000 });
    await act(async () => { render(<Harness />); });
    const button = screen.getByRole("button", {name:"2 秒后可重试"});
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(state.preview).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(button).toHaveTextContent("1 秒后可重试");
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(button).toBeEnabled();
    await act(async () => { fireEvent.click(button); });
    expect(state.preview).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
