import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRouteImportHarness,
  RouteAgentError,
  type RouteModelAdapter,
} from "../src/index";
import {
  evidence,
  expectedNames,
  modelExtraction,
  modelReview,
  note,
  reply,
} from "./fixtures";

afterEach(() => vi.useRealTimers());
function adapter(
  generate = vi.fn().mockResolvedValue(reply(modelExtraction)),
): RouteModelAdapter {
  return { provider: "controlled-provider", model: "test-model", generate };
}

describe("路线 Agent 执行控制", () => {
  it("纯规则完整任务即使注入模型也不会发起模型或地图校正调用", async () => {
    const generate = vi.fn();
    const collect = vi.fn();
    const result = await createRouteImportHarness(
      { model: adapter(generate), mapEvidence: { collect } },
      { extractionMode: "rules_only" },
    ).run({ note });
    expect(result.output.extraction.visits).toHaveLength(26);
    expect(result.output.review).toBeNull();
    expect(result.modelCalls).toBe(0);
    expect(generate).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();
  });
  it("完整模型链路共享执行上下文并汇总两阶段用量", async () => {
    const fullEvidence = {
      ...evidence,
      placeTasks: [...new Set(expectedNames)].map(
        (sourceName) =>
          evidence.placeTasks.find(
            (task) => task.sourceName === sourceName,
          ) ?? { sourceName, candidates: [] },
      ),
    };
    const fullReview = {
      ...modelReview,
      place_decisions: fullEvidence.placeTasks.map((task) =>
        task.sourceName === "果子沟"
          ? modelReview.place_decisions[0]
          : {
              source_name: task.sourceName,
              candidate_id: null,
              needs_confirmation: true,
              reason: "暂无可确定候选",
            },
      ),
    };
    const generate = vi
      .fn()
      .mockResolvedValueOnce(reply(modelExtraction))
      .mockResolvedValueOnce(reply(fullReview));
    const result = await createRouteImportHarness(
      {
        model: adapter(generate),
        contentSource: { load: vi.fn().mockResolvedValue(note) },
        mapEvidence: { collect: vi.fn().mockResolvedValue(fullEvidence) },
      },
      { extractionMode: "model" },
    ).run({ shareText: "分享链接" });
    expect(result.modelCalls).toBe(2);
    expect(result.output.review?.places).toHaveLength(24);
    expect(result.output.review?.roads[0].status).toBe("accepted");
    expect(result.usage).toEqual({
      inputTokens: 200,
      outputTokens: 80,
      cachedInputTokens: 20,
      reasoningTokens: 40,
    });
    expect(result.usageComplete).toBe(true);
  });
  it("规则优先不消费模型调用，事件不带正文或密钥", async () => {
    const generate = vi.fn();
    const events: unknown[] = [];
    const result = await createRouteImportHarness({
      model: adapter(generate),
    }).extract(note, { onEvent: (e) => events.push(e) });
    expect(result.output.visits.map((v) => v.sourceName)).toEqual(
      expectedNames,
    );
    expect(result.modelCalls).toBe(0);
    expect(generate).not.toHaveBeenCalled();
    expect(JSON.stringify(events)).not.toContain("乌鲁木齐");
  });
  it("同一执行流程更换适配器，不改变路线领域结果", async () => {
    for (const provider of ["provider-a", "provider-b"]) {
      const model = { ...adapter(), provider, model: provider + "-model" };
      const result = await createRouteImportHarness(
        { model },
        { extractionMode: "model" },
      ).extract(note);
      expect(result.output.visits.map((v) => v.sourceName)).toEqual(
        expectedNames,
      );
      expect(result.usage.outputTokens).toBe(40);
      expect(result.usage.reasoningTokens).toBe(20);
    }
  });
  it("缺失用量的响应标为统计不完整，不误报免费或零消耗", async () => {
    const generate = vi
      .fn()
      .mockResolvedValue({ ...reply(modelExtraction), usage: null });
    const result = await createRouteImportHarness(
      { model: adapter(generate) },
      { extractionMode: "model" },
    ).extract(note);
    expect(result.modelCalls).toBe(1);
    expect(result.usageComplete).toBe(false);
  });
  it("模型拥堵时仅对结构明确的路线降级，不猜测自然语言", async () => {
    const generate = vi.fn().mockRejectedValue(
      new RouteAgentError("provider_failure", {
        providerCode: "1305",
        retryable: true,
      }),
    );
    const harness = createRouteImportHarness(
      { model: adapter(generate) },
      { extractionMode: "model" },
    );
    const result = await harness.extract(note);
    expect(result.output.method).toBe("rules_fallback");
    expect(result.modelCalls).toBe(1);
    expect(generate).toHaveBeenCalledTimes(1);
    await expect(
      harness.extract({ ...note, text: "昨天去过湖边，然后回家" }),
    ).rejects.toMatchObject({ code: "provider_failure" });
  });
  it("输入、输出和调用预算都在发起下一次调用前限制", async () => {
    const generate = vi
      .fn()
      .mockRejectedValue(
        new RouteAgentError("provider_failure", { retryable: true }),
      );
    const harness = createRouteImportHarness(
      { model: adapter(generate) },
      {
        extractionMode: "model",
        allowRuleFallback: false,
        maxModelCalls: 1,
        maxRetries: 3,
        retryDelayMs: 0,
      },
    );
    await expect(harness.extract(note)).rejects.toMatchObject({
      code: "budget_exceeded",
    });
    expect(generate).toHaveBeenCalledTimes(1);
    await expect(
      createRouteImportHarness(
        { model: adapter(generate) },
        {
          extractionMode: "model",
          maxInputChars: 10,
          allowRuleFallback: false,
        },
      ).extract(note),
    ).rejects.toMatchObject({ code: "budget_exceeded" });
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("显式启用退避时按预算重试，失败次数也计入总调用数", async () => {
    vi.useFakeTimers();
    const generate = vi
      .fn()
      .mockRejectedValueOnce(
        new RouteAgentError("provider_failure", { retryable: true }),
      )
      .mockResolvedValue(reply(modelExtraction));
    const pending = createRouteImportHarness(
      { model: adapter(generate) },
      { extractionMode: "model", maxRetries: 1, retryDelayMs: 50 },
    ).extract(note);
    await vi.advanceTimersByTimeAsync(50);
    expect((await pending).modelCalls).toBe(2);
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it("适配器忽略取消时执行器也能终止，且不会启动后续阶段", async () => {
    const controller = new AbortController();
    const generate = vi.fn(() => new Promise<never>(() => undefined));
    const pending = createRouteImportHarness(
      { model: adapter(generate) },
      { extractionMode: "model" },
    ).extract(note, { signal: controller.signal });
    const assertion = expect(pending).rejects.toMatchObject({
      code: "cancelled",
    });
    controller.abort();
    await assertion;
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("整个任务超时覆盖没有响应的适配器", async () => {
    vi.useFakeTimers();
    const pending = createRouteImportHarness(
      { model: adapter(vi.fn(() => new Promise<never>(() => undefined))) },
      { extractionMode: "model", timeoutMs: 100 },
    ).extract(note);
    const assertion = expect(pending).rejects.toMatchObject({
      code: "timeout",
    });
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
  });
  it("模型无效 JSON 不重试，并可保留明确规则结果", async () => {
    const generate = vi
      .fn()
      .mockResolvedValue({ ...reply(null), content: "坏 JSON" });
    const result = await createRouteImportHarness(
      { model: adapter(generate) },
      { extractionMode: "model", maxRetries: 3 },
    ).extract(note);
    expect(result.output.method).toBe("rules_fallback");
    expect(result.usage.inputTokens).toBe(100);
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("完整链路串联来源、提取与地图证据，地图失败仍保留路线", async () => {
    const collect = vi.fn().mockRejectedValue(new Error("不可公开的地图错误"));
    const result = await createRouteImportHarness({
      contentSource: { load: vi.fn().mockResolvedValue(note) },
      model: adapter(),
      mapEvidence: { collect },
    }).run({ shareText: "分享链接" });
    expect(result.output.extraction.visits).toHaveLength(26);
    expect(result.output.review).toBeNull();
    expect(result.output.status).toBe("needs_confirmation");
    expect(JSON.stringify(result.diagnostics)).not.toContain("不可公开");
  });
  it("多阶段共享调用预算，核验失败不丢弃提取结果", async () => {
    const note2 = {
      ...note,
      text: "D1｜果子沟→巴音布鲁克→独库南段→库车大峡谷",
    };
    const model2 = {
      visits: ["果子沟", "巴音布鲁克", "库车大峡谷"].map((name, i) => ({
        sequence: i + 1,
        name,
        source_day: 1,
        arrival_mode: "driving",
        evidence: note2.text,
      })),
      road_requirements: [],
      uncertainties: [],
    };
    const fullEvidence = {
      ...evidence,
      placeTasks: evidence.placeTasks.concat([
        { sourceName: "巴音布鲁克", candidates: [] },
        { sourceName: "库车大峡谷", candidates: [] },
      ]),
    };
    const generate = vi
      .fn()
      .mockResolvedValueOnce(reply(model2))
      .mockResolvedValue(reply(modelReview));
    const result = await createRouteImportHarness(
      {
        model: adapter(generate),
        mapEvidence: { collect: vi.fn().mockResolvedValue(fullEvidence) },
      },
      { extractionMode: "model", maxModelCalls: 1 },
    ).run({ note: note2 });
    expect(result.modelCalls).toBe(1);
    expect(result.output.extraction.visits).toHaveLength(3);
    expect(result.diagnostics[0].code).toBe("budget_exceeded");
  });
});
