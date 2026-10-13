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
