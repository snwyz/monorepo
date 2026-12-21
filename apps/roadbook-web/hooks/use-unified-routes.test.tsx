import { useRoutePublication } from "@/components/cloud-routes/use-route-publication";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRoutePlanningWorkspace } from "./use-route-planning-workspace";
import { useUnifiedRoutes } from "./use-unified-routes";
import { authBrowserClient } from "@/infrastructure/identity-access/auth-browser-client";

const login = vi.hoisted(() => ({ owner: "", showLogin: vi.fn() }));
vi.mock("@/components/identity-access/account-entry", () => ({
  useAccountAccess: () => ({ account: login.owner ? { id: login.owner } : null, showLogin: login.showLogin }),
}));

const adapter = vi.hoisted(() => ({
  resolveCurrentLocation: vi.fn().mockRejectedValue(new Error("定位不可用")),
  calculateRoute: vi.fn().mockResolvedValue({ scope: "one-way", legs: [] }),
}));
vi.mock("@roadbook/map/web", () => ({
  AmapWebAdapter: { create: async () => adapter }, TencentMapWebAdapter: { create: async () => adapter },
}));

const fetchRoute = vi.fn<typeof fetch>();
const point = { id: "p", name: "成都", address: "成都", coordinate: { latitude: 30, longitude: 104 } };
const remote = { id: "saved", version: 3, name: "远端路线", updatedAt: "2026-12-01T00:00:00Z" };
const controlPoints = [{ ...point.coordinate, id: "p", name: "成都", address: "成都" },
  { ...point.coordinate, longitude: 105, id: "q", name: "终点", address: "终点" }];
function useWorkspace({ owner }: { owner?: string }) {
  const workspace = useRoutePlanningWorkspace();
  return { workspace, routes: useUnifiedRoutes(workspace, owner) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(authBrowserClient, "context").mockResolvedValue({ csrf: "test", nonce: "test", googleClientId: "", emailEnabled: false });
  fetchRoute.mockReset().mockImplementation(async (url, options) => {
    if (String(url).includes("/shares")) return Response.json({ id:"new", version:1, token:"cB_0-zXY1234567890cdeQ", shareId:"s" });
    if (String(url).includes("before=")) return Response.json({ plans: [remote], before: null });
    if (options?.method === "GET") return Response.json({ ...remote, content: {
      name: remote.name, controlPoints, provider: "tencent", scope: "round-trip", strategy: "highway", legTravelModes: {},
    } });
    return Response.json({ id: "new", version: 1 });
  });
  vi.stubGlobal("fetch", fetchRoute);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });
const writes = () => fetchRoute.mock.calls.filter(([, options]) => options?.method !== "GET");

it("登录后新建并编辑自动上传，退出后目录和地图都不显示上个账号的内容", async () => {
  const { result, rerender, unmount } = renderHook(useWorkspace, { initialProps: { owner: "a" } });
  await act(async () => { await result.current.workspace.addPlaceCandidate(point); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
  expect(writes()).toHaveLength(0);
  expect(localStorage.length).toBe(0);
  await act(async () => { await result.current.workspace.addPlaceCandidate({ ...point, coordinate: { ...point.coordinate, longitude: 105 } }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
  expect(writes()).toHaveLength(1);
  expect(writes()[0][0]).toBe("/api/route-plans");
  expect(result.current.routes.catalog).toHaveLength(2);
  expect(result.current.workspace.catalog).toHaveLength(0);
  await act(async () => { rerender({ owner: "b" }); });
  expect(result.current.workspace.activePlan).toBeNull();
  expect(result.current.routes.catalog.map(p => p.name)).toEqual([remote.name]);
  unmount();
});

it("游客登录后静默上传当前路线，后续编辑沿用账号版本，打开其他设备路线恢复地图和往返意图", async () => {
  const { result, rerender, unmount } = renderHook(useWorkspace, { initialProps: { owner: undefined as string | undefined } });
  await act(async () => { await result.current.workspace.addPlaceCandidate(point); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
  expect(writes()).toHaveLength(0);
  expect(localStorage.length).toBe(0);
  await act(async () => { await result.current.workspace.addPlaceCandidate({ ...point, coordinate: { ...point.coordinate, longitude: 105 } }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(writes()).toHaveLength(0);
  act(() => { result.current.workspace.renamePlan("登录前修改"); });
  await act(async () => { rerender({ owner: "a" }); });
  expect(result.current.routes.catalog).toHaveLength(2);
  expect(result.current.workspace.canUndo).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
  expect(writes()).toHaveLength(1);
  expect(JSON.parse(String(writes()[0][1]?.body)).content.name).toBe("登录前修改");
  act(() => { result.current.workspace.undo(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
  expect(writes().map(([url]) => url)).toEqual(["/api/route-plans", "/api/route-plans/new"]);
  fetchRoute.mockClear();
  expect(result.current.routes.catalog).toHaveLength(2);
  await act(async () => { expect(await result.current.routes.load(remote.id)).toBe(true); });
  expect(result.current.workspace.activePlan?.controlPoints).toEqual(controlPoints);
  expect(result.current.workspace.mapProvider).toBe("tencent");
  expect(result.current.workspace.wantsReturn).toBe(true);
  expect(writes()).toHaveLength(0);
  act(() => result.current.workspace.renamePlan("改名"));
  await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
  expect(writes()[0][0]).toBe("/api/route-plans/saved");
  expect(JSON.parse(String(writes()[0][1]?.body))).toMatchObject({ baseVersion: 3, content: { name: "改名" } });
  unmount();
});

function PublicationHarness() {
  const { workspace, routes } = useWorkspace({ owner: login.owner || undefined });
  const publication = useRoutePublication(workspace, routes.library, vi.fn());
  return <>
    <button onClick={async () => {
      await workspace.addPlaceCandidate(point);
      await workspace.addPlaceCandidate({ ...point, id: "q", name: "终点", coordinate: { ...point.coordinate, longitude: 105 } });
    }}>添加地点</button>
    {publication.shareButton}
    {publication.dialog}
  </>;
}

it("游客预览后点击复制，登录后只同步当前路线并生成短链接", async () => {
  vi.useRealTimers();
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) { this.open = false; });
  login.owner = "";
  const view = render(<PublicationHarness />);
  await act(async () => { fireEvent.click(screen.getByText("添加地点")); });
  expect(screen.queryByText("保存到云端")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "分享" }));
  const copy = await screen.findByRole("button", { name: "复制链接" });
  expect(login.showLogin).not.toHaveBeenCalled();
  fireEvent.click(copy);
  expect(writes()).toHaveLength(0);
  const next = login.showLogin.mock.calls[0][2];
  expect(next.notice).toContain("复制这条路线的分享链接");
  await act(async () => {
    login.owner = "a";
    next.resume(login.owner);
    view.rerender(<PublicationHarness />);
  });
  expect(await screen.findByRole("textbox", { name: "分享链接" }))
    .toHaveValue(location.origin + "/s/cB_0-zXY1234567890cdeQ");
  expect(writes().map(([url]) => url)).toEqual(["/api/route-plans","/api/route-plans/new/shares"]);
  view.unmount();
  login.owner = "";
});

it.each(["a", undefined])("已有路线时反复空白、单点和重复地点退出均不建档，归属 %s", async owner => {
  const count = owner ? 14 : 1;
  const rows = Array.from({length:count}, (_,index) => ({...remote, id:"test-"+index, schemaVersion:1, controlPointCount:2}));
  if (owner) fetchRoute.mockResolvedValueOnce(Response.json({plans:rows,before:null}));
  else localStorage.setItem("roadbook.route-plan-catalog.v1", JSON.stringify(rows));
  const { result, unmount } = renderHook(useWorkspace,{initialProps:{ owner }});
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(result.current.routes.catalog).toHaveLength(count);
  for (let i=0; i<3; i++) {
    act(() => { result.current.workspace.createPlan(false); });
    act(() => { result.current.workspace.leavePlan(); });
    act(() => { result.current.workspace.createPlan(false); });
    act(() => { result.current.workspace.addPlaceCandidate(point); result.current.workspace.addPlaceCandidate(point); });
    expect(result.current.workspace.activePlan?.controlPoints).toHaveLength(1);
    expect(result.current.workspace.canUndo).toBe(false);
    act(() => { result.current.workspace.leavePlan(); });
  }
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(result.current.routes.catalog).toHaveLength(count);
  expect(writes()).toHaveLength(0);
  expect(localStorage.length).toBe(owner ? 0 : 1);
  unmount();
});

it("精确定位仅提供候选，目的地确认后一次建档，删除最后一段不能写单点", async () => {
  const { result } = renderHook(useWorkspace, {initialProps:{ owner:"a" }});
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  adapter.resolveCurrentLocation.mockResolvedValueOnce({ approximate:false, coordinate:{ latitude:30, longitude:103 } });
  await act(async () => { result.current.workspace.createPlan(); });
  expect(result.current.workspace.candidateOrigin?.longitude).toBe(103);
  expect(result.current.workspace.activePlan?.controlPoints).toHaveLength(0);
  expect(localStorage.length).toBe(0);
  act(() => { result.current.workspace.addPlaceCandidate(point); });
  const points = result.current.workspace.activePlan!.controlPoints;
  expect(points.map(p => p.longitude)).toEqual([103,104]);
  act(() => { result.current.workspace.removeControlPoint(points[0].id); });
  expect(result.current.workspace.activePlan!.controlPoints).toEqual(points);
  await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
  expect(writes()).toHaveLength(1);
});

it("手选起点优先于迟到定位，登录后有首个有效路段才上传", async () => {
  const { result, rerender } = renderHook(useWorkspace, {initialProps:{ owner:undefined as string | undefined }});
  const location = Promise.withResolvers<unknown>();
  adapter.resolveCurrentLocation.mockReturnValueOnce(location.promise);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  act(() => { result.current.workspace.createPlan(); });
  act(() => { result.current.workspace.addPlaceCandidate(point, false); });
  await act(async () => { location.resolve({approximate:false,coordinate:{ latitude:25,longitude:103 }}); });
  await act(async () => { rerender({owner:"a"}); });
  act(() => { result.current.workspace.addPlaceCandidate({ ...point, coordinate:{latitude:30, longitude:105} }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  expect(result.current.workspace.activePlan?.controlPoints.map(p => p.longitude)).toEqual([104,105]);
  expect(result.current.workspace.catalog).toHaveLength(0);
  expect(writes()).toHaveLength(1);
});

it("目录登录不上传未打开的游客路线，打开后只上传一次", async () => {
  const { result, rerender } = renderHook(useWorkspace, { initialProps: { owner: undefined as string | undefined } });
  act(() => {
    result.current.workspace.addPlaceCandidate(point);
    result.current.workspace.addPlaceCandidate({ ...point, coordinate: { latitude: 30, longitude: 105 } });
    result.current.workspace.leavePlan();
  });
  const guest = result.current.workspace.catalog[0];
  await act(async () => { rerender({ owner: "a" }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
  expect(writes()).toHaveLength(0);
  await act(async () => { expect(await result.current.routes.load(guest.id)).toBe(true); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
  expect(writes()).toHaveLength(1);
  expect(result.current.routes.catalog).toHaveLength(2);
});
