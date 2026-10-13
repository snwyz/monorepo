import { checkCancellation, RouteImportError } from "../domain/errors.ts";

export async function readLimitedText(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string> {
  checkCancellation(signal);
  if (Number(response.headers.get("content-length")) > maxBytes)
    throw new RouteImportError("content_too_large");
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
        throw new RouteImportError("content_too_large");
      }
      result += decoder.decode(value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
