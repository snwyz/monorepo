import type { MapCoordinate, WebMapRouteLeg } from "./web-types";
import { mapOverlayColors } from "./map-overlay-style";

// 两家地图共用静态色阶，按整条去程的累计长度往复过渡，不表示路况。
export const routeGradientColors = [
  "#05bac4", "#03c0c9", "#00c7ce", "#00cdd1", "#01d3cd", "#02d9c8",
  "#03dec2", "#04e2bc", "#05e5b6", "#06e7b0", "#06e9aa", "#05eca6", "#07efa2",
];

export interface RouteStroke {
  leg: WebMapRouteLeg;
  path: MapCoordinate[];
  color: string;
}

const steps = routeGradientColors.length - 1;
const bands = steps * 6;

function edgeLength(a: MapCoordinate, b: MapCoordinate) {
  const scale = Math.cos((a.latitude + b.latitude) * Math.PI / 360);
  return Math.hypot((b.longitude - a.longitude) * scale, b.latitude - a.latitude);
}

/** 只切分显示用的线段。原始顶点、路段归属及点击用的整条折线保持不变。 */
export function createRouteStrokes(legs: WebMapRouteLeg[]): RouteStroke[] {
  const valid = legs.filter((leg) => leg.path.length > 1 && !leg.stale && !leg.failed);
  // 退后的路线保持单色，避免半透明圆头互相叠加形成深色斑点。
  const hasSelection = legs.some((leg) => leg.selected);
  const useGradient = (leg: WebMapRouteLeg) => !leg.isReturn && (!hasSelection || leg.selected);
  let total = 0;
  for (const leg of valid) {
    if (!useGradient(leg)) continue;
    const { path } = leg;
    for (let i = 1; i < path.length; i++) total += edgeLength(path[i - 1], path[i]);
  }

  const strokes: RouteStroke[] = [];
  let distance = 0;
  let band = 0;
  function bandColor() {
    const phase = band % (2 * steps);
    return routeGradientColors[phase <= steps ? phase : 2 * steps - phase];
  }
  for (const leg of valid) {
    const { path } = leg;
    if (!useGradient(leg) || !total) {
      strokes.push({ leg, path, color: leg.isReturn ? mapOverlayColors.returnRouteCore : mapOverlayColors.routeCore });
      continue;
    }

    let part = [path[0]];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      const end = distance + edgeLength(a, b);
      let endsAtCut = false;
      // 全程最多增加 71 个切点，长路线不会按坐标数创建覆盖物。
      while (band < bands - 1 && (band + 1) * total / bands <= end) {
        const cut = (band + 1) * total / bands;
        const ratio = (cut - distance) / (end - distance);
        endsAtCut = cut === end;
        const point = endsAtCut ? b : {
          longitude: a.longitude + (b.longitude - a.longitude) * ratio,
          latitude: a.latitude + (b.latitude - a.latitude) * ratio,
        };
        part.push(point);
        strokes.push({ leg, path: part, color: bandColor() });
        part = [point];
        band++;
      }
      if (!endsAtCut) part.push(b);
      distance = end;
    }
    if (part.length > 1) strokes.push({ leg, path: part, color: bandColor() });
  }
  return strokes;
}
