import type { DrivingRouteLeg, MapCoordinate } from "./web-types";
import { mapRoutePath } from "./route-geometry";

// JSON 数字与坐标字段都是 ASCII。只计花括号、字段名和标点，不含两个数字。
const COORDINATE_OVERHEAD = JSON.stringify({ latitude: 0, longitude: 0 }).length - 2;

function coordinateBytes(point: MapCoordinate) {
  if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return NaN;
  const keys = Object.keys(point);
  if (
    keys.length !== 2 || "toJSON" in point ||
    !((keys[0] === "latitude" && keys[1] === "longitude") ||
      (keys[0] === "longitude" && keys[1] === "latitude"))
  ) return NaN;
  return COORDINATE_OVERHEAD + String(point.latitude).length + String(point.longitude).length;
}

// 元数据仍由 JSON 和 UTF-8 编码器处理，空数组保留方括号。坐标复用长度，但每次出现均计费。
export function routePayloadBytes(key: string, leg: DrivingRouteLeg) {
  const encoder = new TextEncoder();
  const fullSize = () => encoder.encode(key + JSON.stringify(leg)).byteLength;
  if (
    !Array.isArray(leg.path) || !leg.path.length ||
    "toJSON" in leg || "toJSON" in leg.path ||
    (leg.roadSections !== undefined && (
      !Array.isArray(leg.roadSections) || "toJSON" in leg.roadSections
    ))
  ) return fullSize();
  const { values, sectionValue } = mapRoutePath(leg.path, coordinateBytes);
  let bytes = values.length - 1;
  for (const size of values) bytes += size;
  const roadSections = leg.roadSections?.map((section) => {
    if (!section || !Array.isArray(section.path) || "toJSON" in section || "toJSON" in section.path) {
      bytes = NaN;
      return section;
    }
    bytes += Math.max(0, section.path.length - 1);
    for (const point of section.path) bytes += sectionValue(point);
    return { ...section, path: [] };
  });
  // 扩展坐标、非有限数等特殊载荷回退到完整序列化，保持精确的缓存淘汰边界。
  if (!Number.isFinite(bytes)) return fullSize();
  return bytes + encoder.encode(key + JSON.stringify({ ...leg, path: [], roadSections })).byteLength;
}
