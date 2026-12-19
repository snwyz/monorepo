import { createHash } from "node:crypto";

export class RouteError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export const missing = () => new RouteError(404, "路线或分享链接已失效");
export const conflict = () => new RouteError(409, "路线已更新，请重新打开后再编辑");
export const hash = (text: string) => createHash("sha256").update(text).digest("hex");
export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export function check(value: unknown): asserts value {
  if (!value) throw new RouteError(400, "路线数据不完整或格式错误");
}
export function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number, empty = false) {
  check(typeof value === "string" && value.length <= max && !value.includes("\0") && (empty || value.trim()));
  return value;
}
function number(value: unknown, min = 0, max = 1e10) {
  check(typeof value === "number" && Number.isFinite(value) && value >= min && value <= max);
  return value;
}
export const version = (value: unknown) => {
  check(typeof value === "number" && Number.isSafeInteger(value) && value > 0);
  return value;
};
function coordinate(input: unknown) {
  const p = record(input);
  return { latitude: number(p.latitude, -90, 90), longitude: number(p.longitude, -180, 180) };
}
function point(value: unknown) {
  const p = record(value);
  const id = text(p.id, 128);
  check(/^[a-zA-Z0-9_-]+$/.test(id));
  const { latitude, longitude } = coordinate(p);
  return { id, name: text(p.name, 200), address: text(p.address, 1000, true),
    latitude: Number(latitude.toFixed(6)), longitude: Number(longitude.toFixed(6)) };
}
// 只保留白名单内的路线事实，丢弃本机状态、第三方原始响应与客户端声称的归属。
export function parseRoute(raw: unknown) {
  const input = record(raw);
  const name = text(input.name, 200).trim();
  const { strategy, provider } = input;
  check(strategy === "highway" || strategy === "avoid-highway");
  check(provider === "amap" || provider === "tencent");
  check(Array.isArray(input.controlPoints) && input.controlPoints.length <= 20);
  const controlPoints = input.controlPoints.map(point);
  check(new Set(controlPoints.map(p => p.id)).size === controlPoints.length);
  check(controlPoints.some(p => p.latitude !== controlPoints[0].latitude || p.longitude !== controlPoints[0].longitude));
  const supplied = record(input.legTravelModes ?? {});
  const legTravelModes: Record<string, string> = {};
  if (controlPoints.length >= 2) controlPoints.forEach((p, i) => {
    const key = p.id + ":" + controlPoints[(i + 1) % controlPoints.length].id;
    const mode = supplied[key] ?? "driving";
    check(mode === "driving" || mode === "cycling" || mode === "walking");
    if (mode !== "driving") legTravelModes[key] = mode;
  });
  // 算路结果永不随保存上传，避免旧客户端把道路数据误当成权威内容。
  const scope = input.scope;
  check(input.route === undefined && (scope === "one-way" || (scope === "round-trip" && controlPoints.length >= 2)));
  return { name, strategy, provider, controlPoints, legTravelModes, scope };
}
export type Route = ReturnType<typeof parseRoute>;
