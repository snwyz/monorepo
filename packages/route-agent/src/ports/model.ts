export interface ModelTokenUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  /** 已包含在 outputTokens 中，不能重复加总或计费。 */
  reasoningTokens: number;
}

export interface ModelRequest {
  system: string;
  user: string;
  maxOutputTokens: number;
  signal: AbortSignal;
}

export interface ModelReply {
  content: string;
  model: string;
  usage: ModelTokenUsage | null;
}

export interface RouteModelAdapter {
  readonly provider: string;
  readonly model: string;
  generate(request: ModelRequest): Promise<ModelReply>;
}
