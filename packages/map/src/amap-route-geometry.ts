import type { MapCoordinate } from "./web-types";
import { isValidMapCoordinate } from "./web-viewport";
import { mergeRoadSections } from "./route-geometry";

export interface AmapRouteStep {
  polyline?: string;
  road?: unknown;
}

export function parseAmapCoordinate(value: unknown): MapCoordinate | null {
  if (typeof value !== "string") return null;
  const [longitudeText, latitudeText] = value.split(",");
  const coordinate = {
    latitude: Number(latitudeText),
    longitude: Number(longitudeText),
  };
  return isValidMapCoordinate(coordinate) ? coordinate : null;
}

export function decodeAmapGeometry(steps?: AmapRouteStep[] | null) {
  const path: MapCoordinate[] = [];
  const sections = (steps ?? []).map((step) => {
    const section: MapCoordinate[] = [];
    if (typeof step.polyline === "string") {
      for (const item of step.polyline.split(";")) {
        const point = parseAmapCoordinate(item);
        if (!point) continue;
        const previous = path[path.length - 1];
        // 主路径去重，分段保留步骤中的点序和边界，重复点共享同一个坐标。
        if (!previous || previous.latitude !== point.latitude || previous.longitude !== point.longitude) {
          path.push(point);
        }
        section.push(path[path.length - 1]);
      }
    }
    return { name: step.road, path: section };
  });
  return { path, roadSections: mergeRoadSections(sections) };
}
