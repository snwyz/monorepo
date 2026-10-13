import { describe, expect, it } from "vitest";
import {
  assertMatchingEvidence,
  parseStructuredRoute,
  parseXiaohongshuNoteHtml,
  parseXiaohongshuShareText,
} from "../src/index";
import { evidence, expectedNames, note } from "./fixtures";

describe("笔记及路线解析", () => {
  it("从分享文案提取真实域名，拒绝伪装域名和非 HTTPS 链接", () => {
    expect(
      parseXiaohongshuShareText(
        "分享 https://xhslink.cn/o/3u3VWYpftCv 直达笔记",
      ).hostname,
    ).toBe("xhslink.cn");
    for (const url of [
      "http://xhslink.cn/a",
      "https://xiaohongshu.com.evil.test/a",
      "https://xiaohongshu.com@127.0.0.1/a",
    ]) {
      expect(() => parseXiaohongshuShareText(url)).toThrow("unsupported_link");
    }
  });
  it("只读取笔记子对象，支持字符串中的括号和转义，外围脚本不执行", () => {
    const data = {
      id: note.id,
      title: '带 } 和 " 引号的标题',
      desc: note.text,
      imageList: [
        { url: "http://ci.xhscdn.com/a.jpg" },
        { url: "https://evil.test/a.jpg" },
      ],
    };
    const html = `<script>window.__INITIAL_STATE__={"noteData":{"data":{"noteData":${JSON.stringify(data)}}},"other":undefined};throw new Error("不可执行")</script>`;
    const result = parseXiaohongshuNoteHtml(html, note.id);
    expect(result.text).toBe(note.text);
    expect(result.images).toEqual([{ url: "https://ci.xhscdn.com/a.jpg" }]);
    expect(() => parseXiaohongshuNoteHtml(html, "another-id")).toThrow(
      "content_unavailable",
    );
  });
  it("登录页和 HTTP 200 空壳不能作为内容成功", () => {
    expect(() => parseXiaohongshuNoteHtml("登录后查看")).toThrow(
      "content_unavailable",
    );
  });
  it("完整保留 26 次经过、区间车往返、道路要求和原地活动排除", () => {
    const result = parseStructuredRoute(note);
    expect(result.status).toBe("parsed");
    if (result.status !== "parsed") throw new Error("解析失败");
    expect(result.extraction.visits.map((v) => v.sourceName)).toEqual(
      expectedNames,
    );
    expect(result.extraction.visits[0].arrivalMode).toBeNull();
    expect(
      result.extraction.visits
        .filter((v) => v.arrivalMode === "shuttle_bus")
        .map((v) => v.sequence),
    ).toEqual([6, 7]);
    expect(
      result.extraction.roadRequirements.map((r) => [
        r.name,
        r.fromVisitId,
        r.toVisitId,
      ]),
    ).toEqual([
      ["S21沙漠高速", "visit-1", "visit-2"],
      ["阿禾公路", "visit-3", "visit-4"],
      ["独库南段", "visit-21", "visit-22"],
    ]);
    expect(result.extraction.excludedActivities).toHaveLength(1);
  });
  it("不将复杂说明或混合方向误当作确定路线", () => {
    for (const text of [
      "我们去了新疆很多地方",
      "D1｜甲→乙⇄丙",
      "D1｜甲→乙（区间车后徒步）",
      "D1｜甲→S21高速",
      "D1｜甲→乙（先去丙的东门）",
      "D1｜甲→乙然后返回甲",
      "D1｜甲→乙\nD2｜丙原地徒步",
    ]) {
      expect(parseStructuredRoute({ ...note, text }).status).toBe(
        "needs_model",
      );
    }
  });
  it("重复候选、无效坐标和虚假的道路长度在模型调用前拒绝", () => {
    const bad = structuredClone(evidence);
    bad.placeTasks[0].candidates[0].coordinate = [200, 44];
    expect(() => assertMatchingEvidence(bad)).toThrow("invalid_input");
    bad.placeTasks = [];
    bad.roadTasks[0].candidates[0].sections[0].distanceMeters = 999999;
    expect(() => assertMatchingEvidence(bad)).toThrow("invalid_input");
  });
});
