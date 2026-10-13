import type { RouteModelAdapter } from "../ports/model.ts";
import { createOpenAICompatibleModelAdapter } from "./openai-compatible-model-adapter.ts";

/** BigModel 专用参数集中在适配器中，核心流程不认识 GLM 型号。 */
export function createBigModelAdapter(options: {
  apiKey: string;
  model: string;
  reasoningEffort?: "low" | "high" | "max";
  extraBody?: Record<string, unknown>;
  fetch?: typeof fetch;
}): RouteModelAdapter {
  return createOpenAICompatibleModelAdapter({
    ...options,
    provider: "bigmodel",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    extraBody: {
      temperature: 1,
      top_p: 0.95,
      ...(/^glm-5[.-]/.test(options.model)
        ? {
            thinking: { type: "enabled" },
            reasoning_effort: options.reasoningEffort ?? "high",
          }
        : /^glm-4\.[567]/.test(options.model)
          ? { thinking: { type: "enabled" } }
          : {}),
      ...options.extraBody,
    },
  });
}
