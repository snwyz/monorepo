import {
  createRouteImportHarness,
  RouteAgentError,
  type HarnessPolicy,
} from "@roadbook/route-agent";
import {
  createAnthropicModelAdapter,
  createBigModelAdapter,
  createOpenAICompatibleModelAdapter,
} from "@roadbook/route-agent/server";

function configuration() {
  const provider = process.env.ROUTE_IMPORT_MODEL_PROVIDER ?? "bigmodel";
  const model = process.env.ROUTE_IMPORT_MODEL ?? "glm-5.3-flash";
  const apiKey =
    provider === "bigmodel"
      ? (process.env.ZHIPU_API_KEY ?? "")
      : (process.env.ROUTE_IMPORT_MODEL_API_KEY ?? "");
  return { provider, model, apiKey };
}

export function getRouteImportModelStatus() {
  const { provider, model, apiKey } = configuration();
  return {
    model,
    configured:
      ["bigmodel", "openai_compatible", "anthropic"].includes(provider) &&
      Boolean(apiKey.trim()),
  };
}

/** 模型、地址和凭据只由服务端配置决定，客户端不能切换计费模型。 */
export function createVerificationRouteImportHarness(policy: HarnessPolicy) {
  const { provider, model, apiKey } = configuration();
  if (!apiKey.trim()) throw new RouteAgentError("model_not_configured");
  let extraBody: Record<string, unknown> = {};
  if (process.env.ROUTE_IMPORT_MODEL_EXTRA_BODY) {
    try {
      const value: unknown = JSON.parse(
        process.env.ROUTE_IMPORT_MODEL_EXTRA_BODY,
      );
      if (!value || typeof value !== "object" || Array.isArray(value)) throw 0;
      extraBody = value as Record<string, unknown>;
    } catch {
      throw new RouteAgentError("invalid_input");
    }
  }
  const modelAdapter =
    provider === "bigmodel"
      ? createBigModelAdapter({ apiKey, model, extraBody })
      : provider === "anthropic"
        ? createAnthropicModelAdapter({
            apiKey,
            model,
            extraBody,
            baseUrl: process.env.ROUTE_IMPORT_MODEL_BASE_URL,
          })
        : provider === "openai_compatible" &&
            process.env.ROUTE_IMPORT_MODEL_BASE_URL
          ? createOpenAICompatibleModelAdapter({
              provider,
              model,
              apiKey,
              baseUrl: process.env.ROUTE_IMPORT_MODEL_BASE_URL,
              extraBody,
            })
          : null;
  if (!modelAdapter) throw new RouteAgentError("model_not_configured");
  return createRouteImportHarness({ model: modelAdapter }, policy);
}
