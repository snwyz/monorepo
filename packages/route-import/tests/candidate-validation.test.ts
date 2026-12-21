import { describe, expect, it } from "vitest";
import {
  RouteImportError,
  roadCoverage,
  validateRouteExtractionCandidate,
  validateRouteReviewCandidate,
} from "../src/index";
import { evidence } from "./fixtures";

describe("来源无关的路线候选校验", () => {
  const note = {
    id: "candidate-note",
    title: "路线事实",
    text: "甲地→乙地→甲地",
    images: [],
  };
  const candidate = () => ({
    visits: ["甲地", "乙地", "甲地"].map((sourceName, index) => ({
      sequence: index + 1,
      sourceName,
      sourceDay: null,
      arrivalMode: "driving",
      evidence: note.text,
    })),
    roadRequirements: [],
    uncertainties: [],
  });

  it.each([
    "从甲地搭乘接驳车前往乙地，最后回到起点。",
    "D2｜甲地 ⇄ 乙地（区间车往返）",
  ])("按原文复核明确的交通方式与重复经过：%s", (text) => {
    const data = candidate();
    for (const visit of data.visits) {
      visit.evidence = text;
      visit.arrivalMode = "shuttle_bus";
    }
    const validate = () =>
      validateRouteExtractionCandidate(data, { ...note, text });
    expect(validate().visits).toHaveLength(3);
    data.visits[1].arrivalMode = "driving";
    expect(validate).toThrow("invalid_candidate");
    data.visits[1].arrivalMode = "shuttle_bus";
    data.visits.pop();
    expect(validate).toThrow("invalid_candidate");
  });

  it("同一行的证据摘录可以重叠，不同日期的往返不可合并", () => {
    const line = "甲地 ⇄ 乙地（区间车往返）";
    const data = candidate();
    for (const visit of data.visits) {
      visit.evidence = line;
      visit.arrivalMode = "shuttle_bus";
    }
    const validate = (text: string) =>
      validateRouteExtractionCandidate(data, { ...note, text });
    expect(validate("D1｜" + line + "\n" + line).visits).toHaveLength(3);
    expect(() => validate("D1｜" + line + "\nD2｜" + line)).toThrow(
      "invalid_candidate",
    );
  });

  it("不得把数组隐式转换成合法交通方式", () => {
    const data = candidate();
    const visits = data.visits.map((v) => ({ ...v, arrivalMode: ["driving"] }));
    expect(() =>
      validateRouteExtractionCandidate({ ...data, visits }, note),
    ).toThrow("invalid_candidate");
  });

  it("不能跨越其他行程拼接同一行的去返程", () => {
    const text = "从甲地坐区间车去乙地，最后返回甲地。\n丙地";
    const visits = ["甲地", "乙地", "丙地", "乙地", "甲地"].map(
      (sourceName, i) => ({
        sourceName,
        sequence: i + 1,
        sourceDay: null,
        evidence: sourceName,
        arrivalMode: "shuttle_bus",
      }),
    );
    expect(() =>
      validateRouteExtractionCandidate(
        { ...candidate(), visits },
        { ...note, text },
      ),
    ).toThrow("invalid_candidate");
  });

  it.each(["从甲地不坐区间车去乙地。", "从甲地自驾去乙地看日落。"])(
    "不把修饰语当成地名或出行事实：%s",
    (text) => {
      const data = candidate();
      data.visits.pop();
      for (const visit of data.visits) visit.evidence = text;
      expect(
        validateRouteExtractionCandidate(data, { ...note, text }).visits[1]
          .arrivalMode,
      ).toBe("driving");
    },
  );

  it("普通候选保留重复经过，不需要模型协议或模型用量", () => {
    const result = validateRouteExtractionCandidate(candidate(), note);
    expect(result.visits.map((visit) => visit.sourceName)).toEqual([
      "甲地",
      "乙地",
      "甲地",
    ]);
    expect(result.visits.map((visit) => visit.id)).toEqual([
      "visit-1",
      "visit-2",
      "visit-3",
    ]);
    expect(result.visits[0].arrivalMode).toBeNull();
  });

  it("任意来源的候选都不能编造证据或跳过经过序号", () => {
    const data = candidate();
    data.visits[1].evidence = "没有出现的事实";
    expect(() => validateRouteExtractionCandidate(data, note)).toThrow(
      RouteImportError,
    );
    data.visits[1].evidence = note.text;
    data.visits[1].sequence = 8;
    expect(() => validateRouteExtractionCandidate(data, note)).toThrow(
      "invalid_candidate",
    );
  });

  it("普通校正候选同样不能自行确认入口或绕过道路覆盖率", () => {
    const result = validateRouteReviewCandidate(
      {
        places: [
          {
            sourceName: "果子沟",
            candidateId: "huocheng",
            needsConfirmation: false,
            reason: "位置相符",
          },
        ],
        roads: [
          {
            taskId: "duku",
            candidateId: "detour",
            rejectedCandidateIds: [],
            reason: "含 G217",
          },
        ],
        uncertainties: [],
      },
      evidence,
    );
    expect(result.places[0].needsConfirmation).toBe(true);
    expect(result.roads[0]).toMatchObject({
      status: "rejected",
      candidateId: null,
      rejectedCandidateIds: ["detour"],
    });
    expect(
      roadCoverage(evidence.roadTasks[0], evidence.roadTasks[0].candidates[0]),
    ).toBeLessThan(0.04);
  });
});
