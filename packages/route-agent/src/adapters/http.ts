import { checkCancellation, RouteAgentError } from "../runtime/errors.ts";

export async function readLimitedText(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string> {
  checkCancellation(signal);
  if (Number(response.headers.get("content-length")) > maxBytes)
    throw new RouteAgentError("content_too_large");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  let total = 0;
  let result = "";
  try {
    while (true) {
      checkCancellation(signal);
      const { value, done } = await reader.read();
      checkCancellation(signal);
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new RouteAgentError("content_too_large");
      }
      result += decoder.decode(value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export function nonnegativeToken(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0;
}

export function providerCode(value: unknown): string {
  const code = typeof value === "number" ? String(value) : value;
  return typeof code === "string" && /^[\w.-]{1,40}$/.test(code)
    ? code
    : "unknown";
}
