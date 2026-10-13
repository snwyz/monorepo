import { RouteAgentError } from "../runtime/errors.ts";
import type { ModelTokenUsage, RouteModelAdapter } from "../ports/model.ts";
import { nonnegativeToken, providerCode, readLimitedText } from "./http.ts";

export interface OpenAICompatibleModelOptions {
  provider: string;
  model: string;
  /** 只在可信服务端装配，不从用户分享文案或客户端请求中读取。 */
  apiKey: string;
  baseUrl: string;
  extraBody?: Record<string, unknown>;
  fetch?: typeof fetch;
}

export function createOpenAICompatibleModelAdapter(
  options: OpenAICompatibleModelOptions,
): RouteModelAdapter {
  const endpoint = new URL(
    options.baseUrl.replace(/\/$/, "") + "/chat/completions",
  );
  if (
    !options.model ||
    !options.provider ||
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  )
    throw new RouteAgentError("invalid_input");
  const transport = options.fetch ?? globalThis.fetch;
  return {
    provider: options.provider,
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
            authorization: `Bearer ${options.apiKey.trim()}`,
          },
          body: JSON.stringify({
            ...options.extraBody,
            model: options.model,
            messages: [
              { role: "system", content: request.system },
              { role: "user", content: request.user },
            ],
            max_tokens: request.maxOutputTokens,
            stream: false,
          }),
        });
        const raw = await readLimitedText(
          response,
          2 * 1024 * 1024,
          request.signal,
        );
        let data;
        try {
          data = JSON.parse(raw);
        } catch {
          throw new RouteAgentError("provider_failure", {
            httpStatus: response.status,
            retryable: response.status >= 500,
          });
        }
        if (!response.ok)
          throw new RouteAgentError("provider_failure", {
            httpStatus: response.status,
            providerCode: providerCode(data?.error?.code),
            retryable: response.status === 429 || response.status >= 500,
          });
        const usage: ModelTokenUsage | null =
          typeof data?.usage?.prompt_tokens === "number" &&
          typeof data?.usage?.completion_tokens === "number"
            ? {
                inputTokens: nonnegativeToken(data?.usage?.prompt_tokens),
                outputTokens: nonnegativeToken(data?.usage?.completion_tokens),
                cachedInputTokens: nonnegativeToken(
                  data?.usage?.prompt_tokens_details?.cached_tokens,
                ),
                reasoningTokens: nonnegativeToken(
                  data?.usage?.completion_tokens_details?.reasoning_tokens,
                ),
              }
            : null;
        const choice = data?.choices?.[0];
        if (
          choice?.finish_reason !== "stop" ||
          typeof choice?.message?.content !== "string"
        ) {
          throw new RouteAgentError(
            "model_output_incomplete",
            usage ? { usage } : {},
          );
        }
        return {
          content: choice.message.content,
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
