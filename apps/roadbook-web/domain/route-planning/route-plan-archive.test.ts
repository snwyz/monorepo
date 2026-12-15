import { describe, expect, it } from "vitest";
import { copyArchivedPlans, parseRoutePlanArchive, serializeRoutePlanArchive } from "./route-plan-archive";
import { createRoutePlan } from "./model";
const plan = () => ({ ...createRoutePlan("route-a"), controlPoints: [{ id: "point-a", latitude: 30, longitude: 120, name: "起点", address: "地址" }, { id: "point-b", latitude: 31, longitude: 121, name: "终点", address: "地址" }], legTravelModes: { "point-a:point-b": "cycling" as const, "point-b:point-a": "walking" as const } });
describe("本机路线备份契约", () => {
  it("往返出行方式、坐标、名称完整恢复，新副本与原路线独立", () => {
    const original = plan(); const archive = parseRoutePlanArchive(serializeRoutePlanArchive([original])); let sequence = 0;
    const [copy] = copyArchivedPlans(archive.plans, () => `new-${++sequence}`);
    expect(copy.id).not.toBe(original.id); expect(copy.controlPoints[0].id).not.toBe(original.controlPoints[0].id);
    expect(copy.controlPoints.map(p => p.latitude)).toEqual([30, 31]); expect(copy.legTravelModes).toEqual({ "new-1:new-2": "cycling", "new-2:new-1": "walking" });
    copy.controlPoints[0].name = "修改"; expect(original.controlPoints[0].name).toBe("起点");
  });
  it.each(["版本", "坐标", "重复路线", "重复点", "路段", "过多控制点"])("拒绝无效备份：%s", kind => {
    const value = JSON.parse(serializeRoutePlanArchive([plan()]));
    if (kind === "版本") value.version = 2;
    if (kind === "坐标") value.plans[0].controlPoints[0].latitude = 100;
    if (kind === "重复路线") value.plans.push(value.plans[0]);
    if (kind === "重复点") value.plans[0].controlPoints[1].id = "point-a";
    if (kind === "路段") value.plans[0].legTravelModes = { "missing:point-b": "walking" };
    if (kind === "过多控制点") value.plans[0].controlPoints = Array.from({ length: 21 }, (_, i) => ({ ...value.plans[0].controlPoints[0], id: `p-${i}` }));
    expect(() => parseRoutePlanArchive(JSON.stringify(value))).toThrow();
  });
  it("拒绝超限文件和未知坐标系，去除派生及未知字段", () => {
    expect(() => parseRoutePlanArchive(" ".repeat(5 * 1024 * 1024 + 1))).toThrow();
    const value = JSON.parse(serializeRoutePlanArchive([plan()])); value.coordinates = "wgs84";
    expect(() => parseRoutePlanArchive(JSON.stringify(value))).toThrow(); value.coordinates = "gcj02"; value.plans[0].secret = "ignored";
    expect(parseRoutePlanArchive(JSON.stringify(value)).plans[0]).not.toHaveProperty("secret");
  });
});
