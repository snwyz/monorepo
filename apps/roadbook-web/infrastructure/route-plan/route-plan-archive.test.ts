import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalRoutePlanRepository } from "./local-route-plan-repository";
import { createRoutePlan } from "@/domain/route-planning/model";
afterEach(() => vi.unstubAllGlobals());
function setup() {
 const data = new Map<string, string>(); let failed = false;
 const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { if (failed && key.includes("catalog")) throw new Error("QuotaExceededError"); data.set(key, value); }, removeItem: (key: string) => data.delete(key) };
 vi.stubGlobal("window", { localStorage: storage });
 return { repository: new LocalRoutePlanRepository(), data, fail: () => { failed = true; } };
}
function fixture(id: string) {
  return { ...createRoutePlan(id), controlPoints: [1,2].map(i => ({ id: String(i), name: "地点", address: "测试", latitude: 30, longitude: 100+i })) };
}
describe("游客路线的本机写入", () => {
 it("空白、单点及重合地点不能进入本机仓储", () => {
   const { repository, data } = setup();
   const [from,to] = fixture("test").controlPoints;
   for (const controlPoints of [[], [from], [from,{ ...to, longitude:from.longitude }]]) {
     const plan = { ...fixture("test"), controlPoints };
     expect(() => repository.save(plan)).toThrow();
     expect(() => repository.importPlanCopies([plan])).toThrow();
   }
   expect(data.size).toBe(0);
 });
 it("目录写入失败时撤回新副本，既有快照与目录保持原值", () => {
   const { repository, data, fail } = setup(); repository.save(fixture("existing")); const before = [...data]; fail();
   expect(() => repository.save(fixture("new"))).toThrow(); expect([...data]).toEqual(before);
 });
 it("恢复不会覆盖同 ID 路线，损坏目录不得被空列表覆盖", () => {
   const { repository, data } = setup(); repository.save(fixture("existing"));
   expect(() => repository.importPlanCopies([fixture("existing")])).toThrow();
   data.set("roadbook.route-plan-catalog.v1", "broken"); const before = [...data];
   expect(() => repository.importPlanCopies([fixture("copy")])).toThrow(); expect([...data]).toEqual(before);
 });
 it("新路线写入成功才替换原稿，不保留第二份快照", () => {
   const { repository, data } = setup();
   repository.save(fixture("first"));
   repository.save(fixture("second"));
   expect(repository.list().map(plan => plan.id)).toEqual(["second"]);
   expect(repository.load("first")).toBeNull();
   expect(repository.load("second")?.id).toBe("second");
   expect(data.size).toBe(2);
 });
 it("仅允许在空目录恢复一条路线", () => {
   const { repository } = setup();
   expect(() => repository.importPlanCopies([fixture("a"), fixture("b")])).toThrow();
   repository.importPlanCopies([fixture("copy")]);
   expect(() => repository.importPlanCopies([fixture("other")])).toThrow();
   expect(repository.readArchivePlans().map(p => p.id)).toEqual(["copy"]);
 });
});
