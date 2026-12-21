import type { MapCoordinate, RouteRoadSection } from "./web-types";
import { isValidMapCoordinate } from "./web-viewport";

export function mergeRoadSections(
  sections: Array<{
    name: unknown;
    path: MapCoordinate[];
    connectsToPrevious?: boolean;
  }>,
): RouteRoadSection[] {
  const result: RouteRoadSection[] = [];
  let previous: RouteRoadSection | undefined;
  for (const section of sections) {
    const name = typeof section.name === "string" ? section.name.trim() : "";
    if (
      !name ||
      /^(无名道路?|未命名道路?|内部道路?|道路)$/.test(name) ||
      section.path.length < 2 ||
      !section.path.every(isValidMapCoordinate)
    ) {
      previous = undefined;
      continue;
    }
    const start = section.path[0];
    const end = previous?.path[previous.path.length - 1];
    const sharedEndpoint =
      end &&
      Math.abs(end.latitude - start.latitude) < 0.00001 &&
      Math.abs(end.longitude - start.longitude) < 0.00001;
    if (
      previous?.name === name &&
      (sharedEndpoint || section.connectsToPrevious)
    ) {
      for (let i = sharedEndpoint ? 1 : 0; i < section.path.length; i += 1)
        previous.path.push(section.path[i]);
    } else {
      previous = { name, path: [...section.path] };
      result.push(previous);
    }
  }
  return result;
}

// 同一次计算中，道路分段按路线顺序复用坐标对象。若分段独立构造或反向，
// 找不到引用时直接计算，不能按坐标值猜测对应位置。游标仅前进，额外扫描最多一次主路径。
export function mapRoutePath<T>(
  path: MapCoordinate[],
  transform: (point: MapCoordinate) => T,
) {
  const values = path.map(transform);
  let cursor = 0;
  function sectionValue(point: MapCoordinate): T {
    while (cursor < path.length && path[cursor] !== point) cursor++;
    return cursor < path.length ? values[cursor] : transform(point);
  }
  return { values, sectionValue };
}
