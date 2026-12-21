// 使用独立用途的 HMAC 前 16 字节，同一分享 ID 可重建同一码，无需存储明文。
export function routeShareCode(id: string, digest: (purpose: string, value: string) => string) {
  const bytes = Buffer.from(digest("route-share-v2", id), "hex");
  if (bytes.length !== 32) throw new Error("分享摘要长度异常");
  return bytes.subarray(0, 16).toString("base64url");
}

export function isRouteShareCode(value: unknown): value is string {
  // 128 位的无填充 Base64URL 最后一个字符只有两位有效数据。
  return typeof value === "string" && /^[A-Za-z0-9_-]{21}[AQgw]$/.test(value);
}
