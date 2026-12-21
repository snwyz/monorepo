import { describe, expect, it } from "vitest";
import { parseModelExtraction, parseModelReview } from "../src/index";
import {
  evidence,
  expectedNames,
  modelExtraction,
  modelReview,
  note,
} from "./fixtures";

describe("模型输出解码与领域校验", () => {
  it("模型截短证据也不能省略明确返程或把区间车当作自驾", () => {
    const source = { ...note, text: "从西湖坐区间车去灵隐寺，最后返回西湖。" };
    const visits = ["西湖", "灵隐寺", "西湖"].map((name, index) => ({
      name,
      sequence: index + 1,
      evidence: name,
      source_day: null,
      arrival_mode: index === 1 ? "shuttle_bus" : "unknown",
    }));
    const parse = () =>
      parseModelExtraction(
        JSON.stringify({
          visits,
          road_requirements: [],
          uncertainties: [],
        }),
        source,
      );
    expect(parse().visits[2].arrivalMode).toBe("unknown");
    visits[1].arrival_mode = "driving";
    expect(parse).toThrow("invalid_model_output");
    visits[1].arrival_mode = "shuttle_bus";
    visits.pop();
    expect(parse).toThrow("invalid_model_output");
  });
  it("模型结果必须保持连续顺序并提供可在原文定位的证据", () => {
    expect(
      parseModelExtraction(JSON.stringify(modelExtraction), note).visits.map(
        (v) => v.sourceName,
      ),
    ).toEqual(expectedNames);
    const bad = structuredClone(modelExtraction);
    bad.visits[1].evidence = "模型虚构的短句";
    expect(() => parseModelExtraction(JSON.stringify(bad), note)).toThrow(
      "invalid_model_output",
    );
    bad.visits[1] = { ...modelExtraction.visits[1], sequence: 9 };
    expect(() => parseModelExtraction(JSON.stringify(bad), note)).toThrow(
      "invalid_model_output",
    );
    expect(() => parseModelExtraction('{"visits":{}}', note)).toThrow(
      "invalid_model_output",
    );
  });
  it("模型不能自行确认入口，也不能返回列表外的候选", () => {
    const data = structuredClone(modelReview);
    data.place_decisions[0].needs_confirmation = false;
    expect(
      parseModelReview(JSON.stringify(data), evidence).places[0]
        .needsConfirmation,
    ).toBe(true);
    data.place_decisions[0].candidate_id = "invented";
    expect(() => parseModelReview(JSON.stringify(data), evidence)).toThrow(
      "invalid_model_output",
    );
  });
  it("村镇全名必须有原文依据，归一化回对应路线证据中的名称", () => {
    const data = structuredClone(modelExtraction);
    data.visits[20].name = "巴音布鲁克镇";
    expect(() => parseModelExtraction(JSON.stringify(data), note)).toThrow(
      "invalid_model_output",
    );
    const parsed = parseModelExtraction(JSON.stringify(data), {
      ...note,
      text: note.text + "\n🏠 巴音布鲁克镇",
    });
    expect(parsed.visits[20].sourceName).toBe("巴音布鲁克");
    expect(parsed.roadRequirements[2].fromVisitId).toBe("visit-21");
  });
  it("程序拒绝主要里程不满足独库要求的模型选择", () => {
    const data = structuredClone(modelReview);
    data.road_decisions[0] = {
      ...data.road_decisions[0],
      candidate_id: "detour",
      rejected_candidate_ids: [],
    };
    const result = parseModelReview(JSON.stringify(data), evidence).roads[0];
    expect(result.status).toBe("rejected");
    expect(result.candidateId).toBeNull();
    expect(result.coverageRatio).toBeLessThan(0.04);
    expect(
      parseModelReview(JSON.stringify(modelReview), evidence).roads[0].status,
    ).toBe("accepted");
  });
});
