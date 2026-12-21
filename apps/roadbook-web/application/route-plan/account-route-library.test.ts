// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRoutePlan, type RoutePlanSummary } from "@/domain/route-planning/model";
import { cloudClient, CloudRouteError } from "@/infrastructure/route-plan/cloud-routes";
import { publicationContent } from "@/infrastructure/route-plan/local-route-publication";
import { AccountRouteLibrary } from "./account-route-library";

const plan = { ...createRoutePlan("local"), name: "甲乙", controlPoints: [
  { id: "a", latitude: 30, longitude: 101.12345678, name: "甲", address: "甲" },
  { id: "b", latitude: 31, longitude: 102, name: "乙", address: "乙" },
] };
const content = publicationContent(plan, "amap", false);
const remote = { id: "remote", version: 1, name: plan.name, updatedAt: "2026-12-01T00:00:00Z" };
const guest: RoutePlanSummary = { id: plan.id, name: plan.name, controlPointCount: 2,
  updatedAt: plan.updatedAt, schemaVersion: 1, loadable: true };
const stops: (() => void)[] = [];
function setup(owner = "user") {
  const api = cloudClient(owner, null);
  const list = vi.spyOn(api, "list").mockResolvedValue({ plans: [], before: null });
  const save = vi.spyOn(api, "save").mockImplementation(async (_, base) => ({ id: remote.id, version: base + 1 }));
  const open = vi.spyOn(api, "open").mockResolvedValue({ ...remote, content });
  const library = new AccountRouteLibrary(owner, api);
  const stop = library.start();
  stops.push(stop);
  return { library, api, list, save, open, stop };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  stops.splice(0).forEach(stop => stop());
  localStorage.clear(); sessionStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks();
});

it("登录读取分页目录，按编辑时间合并同名的不同路线，按需读取详情并恢复设置", async () => {
  const { library, list, save, open } = setup();
  list.mockResolvedValueOnce({ plans: [remote], before: "page" }).mockResolvedValueOnce({
    plans: [{ ...remote, id: "other", updatedAt: "2026-11-01T00:00:00Z" }], before: null,
  });
  await library.refresh();
  expect(library.catalog([{ ...guest, updatedAt: "2026-12-04T00:00:00Z" }]).map(p => p.id)).toEqual(["local", "remote", "other"]);
  expect(open).not.toHaveBeenCalled();
  open.mockResolvedValueOnce({ ...remote, content: { ...content, provider: "tencent", scope: "round-trip" } });
  const loaded = await library.open(remote.id);
  expect(loaded).toMatchObject({ provider: "tencent", includeReturn: true, plan: { controlPoints: content.controlPoints } });
  expect(library.catalog([guest])).toHaveLength(3);
  expect(save).not.toHaveBeenCalled();
});

it("仅合并当前草稿，账号编辑不写回原草稿，刷新或切换账号不串数据", async () => {
  const { library, save, stop } = setup();
  await library.refresh();
  expect(library.catalog([guest])).toEqual([guest]);
  expect(save).not.toHaveBeenCalled();
  const adopted = library.adopt(plan, "amap", false);
  expect(adopted.plan.id).not.toBe(plan.id);
  await library.flush(adopted.plan.id);
  expect(library.catalog([guest])).toHaveLength(1);
  stop();
  const other = setup("other");
  await other.library.refresh();
  expect(other.library.catalog([guest])).toEqual([guest]);
  const signedIn = setup();
  // 登录会在首屏目录返回前绑定活动草稿，此时也应复用本机已有回执。
  expect(signedIn.library.adopt(plan, "amap", false).plan.id).toBe(adopted.plan.id);
  signedIn.list.mockResolvedValue({ plans: [remote], before: null });
  await signedIn.library.refresh();
  expect(signedIn.library.catalog([guest]).map(p => p.id)).toEqual([adopted.plan.id]);
  expect(signedIn.library.catalog([{ ...guest, updatedAt: "2026-12-31" }])).toHaveLength(2);
  expect(signedIn.save).not.toHaveBeenCalled();
});

it("新建空白不上传，连续编辑合并，重复分享复用回执，切换供应商沿用版本", async () => {
  const { library, save } = setup();
  const empty = createRoutePlan(plan.id);
  library.register(empty, "amap");
  expect(library.owns(empty.id)).toBe(false);
  expect(() => library.stage(empty, "amap", false)).toThrow();
  expect(() => library.adopt({ ...plan, controlPoints: plan.controlPoints.slice(0,1) }, "amap", false)).toThrow();
  expect(localStorage.length).toBe(0);
  library.register(plan, "amap");
  await vi.advanceTimersByTimeAsync(1200);
  expect(save).not.toHaveBeenCalled();
  library.stage({ ...plan, name: "临时" }, "amap", false);
  library.stage(plan, "amap", false);
  expect(library.syncStatus(plan.id)).toBe("pending");
  await vi.advanceTimersByTimeAsync(710);
  expect(library.syncStatus(plan.id)).toBe("synced");
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0][2]).toEqual(content);
  await library.publish(plan, "amap", false);
  expect(save).toHaveBeenCalledTimes(1);
  await library.publish(plan, "tencent", true);
  expect(save.mock.calls[1].slice(0, 2)).toEqual(["remote", 1]);
  expect(save.mock.calls[1][2]).toMatchObject({ provider: "tencent", scope: "round-trip" });
});

it("保存时继续编辑，按版本串行提交，分享等待最新修订", async () => {
  const { library, save } = setup();
  const first = Promise.withResolvers<{id: string; version: number}>();
  save.mockReturnValueOnce(first.promise);
  library.register(plan, "amap");
  const pending = library.publish(plan, "amap", false);
  const latest = library.publish({ ...plan, name: "最新" }, "amap", false);
  expect(save).toHaveBeenCalledTimes(1);
  first.resolve(remote);
  expect(await latest).toMatchObject({ version: 2, content: { name: "最新" } });
  await pending;
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1].slice(0, 2)).toEqual(["remote", 1]);
});

it("断网丢失新建回执，重载后用原幂等键重试，后续修改不重复新建", async () => {
  const { library, save, stop } = setup();
  library.register(plan, "amap");
  save.mockRejectedValueOnce(new Error("断网"));
  await expect(library.publish(plan, "amap", false)).rejects.toThrow("断网");
  expect(library.issue(plan.id)).toBe("retry");
  expect(library.syncStatus(plan.id)).toBe("failed");
  library.stage({ ...plan, name: "后来修改" }, "amap", false);
  stop();
  const next = setup();
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(800);
  expect(next.save.mock.calls[0]).toEqual(save.mock.calls[0]);
  expect(next.save.mock.calls[1].slice(0, 2)).toEqual(["remote", 1]);
  expect(next.library.issue(plan.id)).toBeUndefined();
});

it("云端冲突不覆盖，另存后原账号路线与副本都在目录", async () => {
  const { library, save, list } = setup();
  list.mockResolvedValue({ plans: [remote], before: null });
  await library.refresh();
  const original = await library.open(remote.id);
  save.mockRejectedValueOnce(new CloudRouteError("版本冲突", 409));
  const changed = { ...original.plan, name: "副本" };
  await expect(library.publish(changed, "amap", false)).rejects.toThrow();
  expect(library.issue(changed.id)).toBe("conflict");
  save.mockResolvedValueOnce({ id: "copy", version: 1 });
  await library.publish(changed, "amap", false, true);
  expect(save.mock.calls[1][1]).toBe(0);
  expect(library.catalog([]).map(row => row.name)).toContain("副本");
  expect(library.catalog([])).toHaveLength(2);
  expect((await library.open(remote.id)).plan.id).not.toBe(changed.id);
  expect((await library.open(changed.id)).plan.name).toBe("副本");
});

it("账号路线删除失败保留缓存，成功后只移除账号副本", async () => {
  const { library, api } = setup();
  const item = library.adopt(plan, "amap", false);
  await library.flush(item.plan.id);
  const remove = vi.spyOn(api, "remove").mockRejectedValueOnce(new Error("断网")).mockResolvedValueOnce(remote);
  await expect(library.remove(item.plan.id)).rejects.toThrow("断网");
  expect(library.catalog([guest]).map(p => p.id)).toEqual([item.plan.id]);
  await library.remove(item.plan.id);
  expect(remove).toHaveBeenCalledWith(remote.id, 1);
  expect(library.catalog([guest])).toEqual([guest]);
});

it("刷新后保留版本冲突，自动重连不会覆盖云端", async () => {
  const { library, save, stop } = setup();
  library.accept(plan.id, { ...remote, content });
  save.mockRejectedValueOnce(new CloudRouteError("版本冲突", 409));
  await expect(library.publish({ ...plan, name: "离线编辑" }, "amap", false)).rejects.toThrow();
  stop();
  const next = setup();
  await vi.advanceTimersByTimeAsync(1200);
  expect(next.library.issue(plan.id)).toBe("conflict");
  expect((await next.library.open(plan.id)).plan.name).toBe("离线编辑");
  expect(next.save).not.toHaveBeenCalled();
});

it("删除等待在途创建回执，期间拒绝新写入，迟到目录不复活路线", async () => {
  const { library, api, save, list } = setup();
  const first = Promise.withResolvers<{id:string;version:number}>();
  const page = Promise.withResolvers<{plans:typeof remote[];before:null}>();
  save.mockReturnValueOnce(first.promise);
  const remove = vi.spyOn(api, "remove").mockResolvedValue(remote);
  library.register(plan,"amap");
  const writing = library.publish(plan,"amap",false);
  const deleting = library.remove(plan.id);
  expect(remove).not.toHaveBeenCalled();
  expect(() => library.stage(plan,"amap",false)).toThrow();
  list.mockReturnValueOnce(page.promise);
  const refresh = library.refresh();
  first.resolve(remote);
  await Promise.all([writing,deleting]);
  page.resolve({plans:[remote],before:null});
  await refresh;
  expect(remove).toHaveBeenCalledWith(remote.id,remote.version);
  expect(library.catalog([])).toHaveLength(0);
  expect(localStorage.length).toBe(0);
});
