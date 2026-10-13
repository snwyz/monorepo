import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { MatchingEvidence } from "@roadbook/route-import";
import { parseModelExtraction, parseModelReview } from "../src/index";
import { expectedNames } from "./fixtures";

const saved = JSON.parse(
  readFileSync(
    new URL("./fixtures/recorded-glm.json", import.meta.url),
    "utf8",
  ),
);

describe("已保存 GLM 实测响应的离线回放", () => {
  it("真实提取答案通过新核心校验，26 次经过与区间车仍完整", () => {
    const output = saved.extraction;
    // 完整正文没有落盘；回放只使用已有响应中的原文证据片段。
    const text =
      [
        ...new Set(
          [...output.visits, ...output.road_requirements].map(
            (v: { evidence: string }) => v.evidence,
          ),
        ),
      ].join("\n") + "\n🏠 巴音布鲁克镇"; // 已独立核读的住宿原文，解释模型的村镇全名来源。
    const parsed = parseModelExtraction(JSON.stringify(output), {
      id: saved.noteId,
      title: "响应回放",
      text,
      images: [],
    });
    expect(parsed.visits.map((v) => v.sourceName)).toEqual(expectedNames);
    expect(
      parsed.visits.filter((v) => v.arrivalMode === "shuttle_bus"),
    ).toHaveLength(2);
    expect(parsed.roadRequirements).toHaveLength(3);
  });
  it("真实候选选择可归一化，独库判定由核心独立核验", () => {
    const parsed = parseModelReview(
      JSON.stringify(saved.review),
      saved.evidence as MatchingEvidence,
    );
    expect(parsed.places).toHaveLength(7);
    expect(parsed.places.every((p) => p.needsConfirmation)).toBe(true);
    expect(parsed.roads[0]).toMatchObject({
      status: "accepted",
      candidateId: "road-b",
    });
  });
});
