import { RouteAgentError } from "../runtime/errors.ts";
import type { RouteModelAdapter } from "../ports/model.ts";
import { nonnegativeToken, providerCode, readLimitedText } from "./http.ts";

/** 不同协议在基础设施归一化，Agent 流程不依赖 messages 响应格式。 */
export function createAnthropicModelAdapter(options: {
  apiKey: string;
  model: string;
  baseUrl?: string;
  extraBody?: Record<string, unknown>;
  fetch?: typeof fetch;
}): RouteModelAdapter {
  const endpoint = new URL(
    (options.baseUrl ?? "https://api.anthropic.com/v1").replace(/\/$/, "") +
      "/messages",
  );
  if (
    !options.model ||
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  )
    throw new RouteAgentError("invalid_input");
  const transport = options.fetch ?? globalThis.fetch;
  return {
    provider: "anthropic",
    model: options.model,
    async generate(request) {
      if (!options.apiKey.trim())
        throw new RouteAgentError("model_not_configured");
      try {
        const response = await transport(endpoint.href, {
          method: "POST",
          cache: "no-store",
          redirect: "error",
          signal: request.signal,
          headers: {
            "content-type": "application/json",
            "x-api-key": options.apiKey.trim(),
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            ...options.extraBody,
            model: options.model,
            system: request.system,
            messages: [{ role: "user", content: request.user }],
            max_tokens: request.maxOutputTokens,
            stream: false,
          }),
        });
        let data;
        try {
          data = JSON.parse(
            await readLimitedText(response, 2 * 1024 * 1024, request.signal),
          );
        } catch (error) {
          if (error instanceof RouteAgentError) throw error;
          throw new RouteAgentError("provider_failure", {
            httpStatus: response.status,
            retryable: response.status >= 500,
          });
        }
        if (!response.ok)
          throw new RouteAgentError("provider_failure", {
            httpStatus: response.status,
            providerCode: providerCode(data?.error?.type),
            retryable: response.status === 429 || response.status >= 500,
          });
        const usage =
          typeof data?.usage?.input_tokens === "number" &&
          typeof data?.usage?.output_tokens === "number"
            ? {
                inputTokens:
                  nonnegativeToken(data?.usage?.input_tokens) +
                  nonnegativeToken(data?.usage?.cache_creation_input_tokens) +
                  nonnegativeToken(data?.usage?.cache_read_input_tokens),
                outputTokens: nonnegativeToken(data?.usage?.output_tokens),
                cachedInputTokens: nonnegativeToken(
                  data?.usage?.cache_read_input_tokens,
                ),
                reasoningTokens: 0,
              }
            : null;
        if (data?.stop_reason !== "end_turn" || !Array.isArray(data.content))
          throw new RouteAgentError(
            "model_output_incomplete",
            usage ? { usage } : {},
          );
        const content = data.content
          .filter(
            (b: { type?: string; text?: unknown }) =>
              b?.type === "text" && typeof b.text === "string",
          )
          .map((b: { text: string }) => b.text)
          .join("");
        if (!content)
          throw new RouteAgentError(
            "model_output_incomplete",
            usage ? { usage } : {},
          );
        return {
          content,
          model: typeof data.model === "string" ? data.model : options.model,
          usage,
        };
      } catch (error) {
        if (request.signal.aborted) throw new RouteAgentError("cancelled");
        if (error instanceof RouteAgentError) throw error;
        throw new RouteAgentError("provider_failure");
      }
    },
  };
}
