import type { ModelTokenUsage } from "../ports/model.ts";

export type RouteAgentErrorCode =
  | "invalid_input"
  | "content_too_large"
  | "invalid_model_output"
  | "model_not_configured"
  | "provider_failure"
  | "model_output_incomplete"
  | "budget_exceeded"
  | "cancelled"
  | "timeout";

/** 错误只携带可公开的诊断字段，不存原文、密钥或供应商错误正文。 */
export class RouteAgentError extends Error {
  constructor(
    public readonly code: RouteAgentErrorCode,
    public readonly details: {
      httpStatus?: number;
      providerCode?: string;
      retryable?: boolean;
      usage?: ModelTokenUsage;
    } = {},
  ) {
    super(code);
    this.name = "RouteAgentError";
  }
}

export function checkCancellation(signal: AbortSignal): void {
  if (signal.aborted) throw new RouteAgentError("cancelled");
}
