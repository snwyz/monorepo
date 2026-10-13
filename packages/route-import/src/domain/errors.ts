export type RouteImportErrorCode =
  | "invalid_input"
  | "unsupported_link"
  | "content_unavailable"
  | "content_too_large"
  | "invalid_candidate"
  | "cancelled";

/** 导入错误仅描述来源或候选，不携带模型协议和用量。 */
export class RouteImportError extends Error {
  constructor(public readonly code: RouteImportErrorCode) {
    super(code);
    this.name = "RouteImportError";
  }
}

export function checkCancellation(signal: AbortSignal): void {
  if (signal.aborted) throw new RouteImportError("cancelled");
}
