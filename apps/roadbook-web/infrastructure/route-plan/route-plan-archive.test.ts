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
describe("导入副本的本机写入", () => {
 it("目录写入失败时撤回新副本，既有快照与目录保持原值", () => {
   const { repository, data, fail } = setup(); repository.save(createRoutePlan("existing")); const before = [...data]; fail();
   expect(() => repository.importPlanCopies([createRoutePlan("copy1"), createRoutePlan("copy2")])).toThrow(); expect([...data]).toEqual(before);
 });
 it("恢复不会覆盖同 ID 路线，损坏目录不得被空列表覆盖", () => {
   const { repository, data } = setup(); repository.save(createRoutePlan("existing"));
   expect(() => repository.importPlanCopies([createRoutePlan("existing")])).toThrow();
   data.set("roadbook.route-plan-catalog.v1", "broken"); const before = [...data];
   expect(() => repository.importPlanCopies([createRoutePlan("copy")])).toThrow(); expect([...data]).toEqual(before);
 });
 it("成功导入后可列出与读取全部副本", () => {
   const { repository } = setup(); repository.save(createRoutePlan("existing")); repository.importPlanCopies([createRoutePlan("copy")]);
   expect(repository.list()).toHaveLength(2); expect(repository.readArchivePlans().map(p => p.id).sort()).toEqual(["copy", "existing"]);
 });
});
