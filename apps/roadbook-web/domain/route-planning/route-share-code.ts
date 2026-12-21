// 无填充 Base64URL 编码的 16 字节，末字符限于四种规范取值。
export function isRouteShareCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{21}[AQgw]$/.test(value);
}
