import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isImportedRouteVerificationPreview } from "./verification-preview";

function fixture() {
  return JSON.parse(readFileSync(new URL("../../docs/迭代文档/2026-10-12-笔记链接完整路线验证结果.json", import.meta.url), "utf8"));
}

describe("真实笔记路线导入验证", () => {
  it("完整保留超过 20 点的路线和两次重复经过", () => {
    const data = fixture();
    expect(isImportedRouteVerificationPreview(data)).toBe(true);
    expect(data.visits).toHaveLength(26);
    expect(data.legs).toHaveLength(25);
    expect(data.visits.filter((v: { source_name: string }) => v.source_name === "白哈巴")).toHaveLength(2);
    expect(data.visits[0].source_name).toBe(data.visits[25].source_name);
  });
  it("拒绝打乱经过顺序的路段", () => {
    const data = fixture();
    data.legs[3].to_id = data.visits[8].id;
    expect(isImportedRouteVerificationPreview(data)).toBe(false);
  });
  it("区间车不允许冒充已计算的自驾道路或计入里程", () => {
    const data = fixture();
    data.legs[4].status = "road_calculated";
    data.legs[4].distance_meters = 12000;
    expect(isImportedRouteVerificationPreview(data)).toBe(false);
  });
  it("拒绝无效坐标，保留道路参考形状", () => {
    const data = fixture();
    expect(data.legs[20].status).toBe("road_reference");
    data.legs[20].path[0][1] = 190;
    expect(isImportedRouteVerificationPreview(data)).toBe(false);
  });
});
