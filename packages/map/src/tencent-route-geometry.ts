import type { MapCoordinate } from "./web-types";
import { mergeRoadSections } from "./route-geometry";

export interface TencentRouteGeometry {
  polyline?: number[];
  steps?: Array<{ road_name?: unknown; polyline_idx?: number[] }>;
}

// 腾讯下标指向原始经纬度数值数组，结束下标包含在范围内。
export function getTencentRoadPath(
  path: MapCoordinate[],
  indices?: number[],
): MapCoordinate[] {
  if (!indices || indices.length !== 2) return [];
  const [start, end] = indices;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    start % 2 !== 0 ||
    end % 2 !== 1 ||
    end <= start ||
    end >= path.length * 2
  )
    return [];
  return path.slice(start / 2, (end + 1) / 2);
}

function decodeTencentPolyline(polyline: number[] | undefined): MapCoordinate[] {
  if (!polyline || polyline.length < 4 || polyline.length % 2 !== 0) return [];
  let latitude = polyline[0];
  let longitude = polyline[1];
  const path = [{ latitude, longitude }];
  for (let index = 2; index < polyline.length; index += 2) {
    latitude += polyline[index] / 1_000_000;
    longitude += polyline[index + 1] / 1_000_000;
    path.push({ latitude, longitude });
  }
  return path;
}

export function decodeTencentGeometry(route: TencentRouteGeometry) {
  const path = decodeTencentPolyline(route.polyline);
  const sections = (route.steps ?? []).map((step, index, steps) => ({
    name: step.road_name,
    path: getTencentRoadPath(path, step.polyline_idx),
    // 腾讯相邻步骤可不共享端点，以原始索引连续性确认同一路径上的连接。
    connectsToPrevious: step.polyline_idx?.[0] === (steps[index - 1]?.polyline_idx?.[1] ?? -2) + 1,
  }));
  return { path, roadSections: mergeRoadSections(sections) };
}
