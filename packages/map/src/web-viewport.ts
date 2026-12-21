import type {
  MapCoordinate,
  WebMapViewportPadding,
} from "./web-types";

export interface WebMapViewportState {
  center: MapCoordinate;
  zoom: number;
  width: number;
  height: number;
}

export interface WebMapCoordinateBounds {
  southwest: MapCoordinate;
  northeast: MapCoordinate;
  validCoordinateCount: number;
}

const TILE_SIZE = 256;
const MAX_MERCATOR_LATITUDE = 85.05112878;

export function isValidMapCoordinate(coordinate: MapCoordinate) {
  return Number.isFinite(coordinate.latitude)
    && Number.isFinite(coordinate.longitude)
    && coordinate.latitude >= -90
    && coordinate.latitude <= 90
    && coordinate.longitude >= -180
    && coordinate.longitude <= 180
    && (Math.abs(coordinate.latitude) > 0.000001
      || Math.abs(coordinate.longitude) > 0.000001);
}

export function getCoordinateBounds(
  coordinates: MapCoordinate[],
): WebMapCoordinateBounds | null {
  let minLatitude = Number.POSITIVE_INFINITY;
  let maxLatitude = Number.NEGATIVE_INFINITY;
  let minLongitude = Number.POSITIVE_INFINITY;
  let maxLongitude = Number.NEGATIVE_INFINITY;
  let validCoordinateCount = 0;

  for (let index = 0; index < coordinates.length; index += 1) {
    const coordinate = coordinates[index];
    if (!isValidMapCoordinate(coordinate)) continue;
    validCoordinateCount += 1;
    minLatitude = Math.min(minLatitude, coordinate.latitude);
    maxLatitude = Math.max(maxLatitude, coordinate.latitude);
    minLongitude = Math.min(minLongitude, coordinate.longitude);
    maxLongitude = Math.max(maxLongitude, coordinate.longitude);
  }

  if (validCoordinateCount === 0) return null;
  return {
    southwest: { latitude: minLatitude, longitude: minLongitude },
    northeast: { latitude: maxLatitude, longitude: maxLongitude },
    validCoordinateCount,
  };
}

function projectCoordinate(coordinate: MapCoordinate, worldSize: number) {
  const latitude = Math.max(
    -MAX_MERCATOR_LATITUDE,
    Math.min(MAX_MERCATOR_LATITUDE, coordinate.latitude),
  );
  const sine = Math.sin(latitude * Math.PI / 180);
  return {
    x: (coordinate.longitude + 180) / 360 * worldSize,
    y: (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * worldSize,
  };
}

/** 将目标置于扣除业务面板后的可视区中心，保留地图容器尺寸。 */
export function getPaddedMapCenter(coordinate: MapCoordinate, zoom: number, padding: WebMapViewportPadding): MapCoordinate {
  const worldSize = TILE_SIZE * 2 ** zoom;
  const point = projectCoordinate(coordinate, worldSize);
  const x = point.x + (padding.right - padding.left) / 2;
  const y = point.y + (padding.bottom - padding.top) / 2;
  return {
    longitude: x / worldSize * 360 - 180,
    latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / worldSize))) * 180 / Math.PI,
  };
}

/** 按真实可视区计算道路视野，避免供应商把非对称避让压缩为统一边距。 */
export function getCoordinateFitView(coordinates: MapCoordinate[], width: number, height: number, padding: WebMapViewportPadding) {
  const bounds = getCoordinateBounds(coordinates);
  const availableWidth = width - padding.left - padding.right;
  const availableHeight = height - padding.top - padding.bottom;
  if (!bounds || availableWidth <= 0 || availableHeight <= 0) return null;
  const southwest = projectCoordinate(bounds.southwest, TILE_SIZE);
  const northeast = projectCoordinate(bounds.northeast, TILE_SIZE);
  const spanX = Math.abs(northeast.x - southwest.x);
  const spanY = Math.abs(northeast.y - southwest.y);
  const zoom = Math.max(3, Math.min(18, Math.floor(Math.log2(Math.min(
    spanX > 0 ? availableWidth / spanX : Infinity,
    spanY > 0 ? availableHeight / spanY : Infinity,
  )) - 0.25)));
  const center = {
    longitude: (bounds.southwest.longitude + bounds.northeast.longitude) / 2,
    latitude: Math.atan(Math.sinh(Math.PI * (1 - (southwest.y + northeast.y) / TILE_SIZE))) * 180 / Math.PI,
  };
  return { center: getPaddedMapCenter(center, zoom, padding), zoom };
}

function wrappedHorizontalDelta(value: number, center: number, worldSize: number) {
  let delta = value - center;
  if (delta > worldSize / 2) delta -= worldSize;
  if (delta < -worldSize / 2) delta += worldSize;
  return delta;
}

export function areCoordinatesInsideViewport(
  coordinates: MapCoordinate[],
  viewport: WebMapViewportState,
  padding: WebMapViewportPadding,
) {
  if (
    coordinates.length === 0
    || viewport.width <= padding.left + padding.right
    || viewport.height <= padding.top + padding.bottom
  ) return false;

  const worldSize = TILE_SIZE * 2 ** viewport.zoom;
  const projectedCenter = projectCoordinate(viewport.center, worldSize);
  const left = -viewport.width / 2 + padding.left;
  const right = viewport.width / 2 - padding.right;
  const top = -viewport.height / 2 + padding.top;
  const bottom = viewport.height / 2 - padding.bottom;

  let validCoordinateCount = 0;
  for (let index = 0; index < coordinates.length; index += 1) {
    const coordinate = coordinates[index];
    if (!isValidMapCoordinate(coordinate)) continue;
    validCoordinateCount += 1;
    const projected = projectCoordinate(coordinate, worldSize);
    const x = wrappedHorizontalDelta(projected.x, projectedCenter.x, worldSize);
    const y = projected.y - projectedCenter.y;
    if (x < left || x > right || y < top || y > bottom) return false;
  }
  return validCoordinateCount > 0;
}

export function createViewportProjector(viewport: WebMapViewportState) {
  const worldSize = TILE_SIZE * 2 ** viewport.zoom;
  const center = projectCoordinate(viewport.center, worldSize);
  return (coordinate: MapCoordinate) => {
    const point = projectCoordinate(coordinate, worldSize);
    return {
      x: viewport.width / 2 + wrappedHorizontalDelta(point.x, center.x, worldSize),
      y: viewport.height / 2 + point.y - center.y,
    };
  };
}

export function projectCoordinateToViewport(coordinate: MapCoordinate, viewport: WebMapViewportState) {
  return createViewportProjector(viewport)(coordinate);
}
