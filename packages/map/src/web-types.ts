export interface MapCoordinate {
  latitude: number;
  longitude: number;
}

/** 成都天府广场附近（GCJ-02），只表示默认视野，不代表用户所在位置。 */
export const DEFAULT_WEB_MAP_CENTER: Readonly<MapCoordinate> = {
  latitude: 30.657297,
  longitude: 104.063749,
};

export interface WebMapLocation {
  coordinate: MapCoordinate;
  approximate: boolean;
}

export interface WebMapViewportPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface WebMapFitOptions {
  padding?: WebMapViewportPadding;
  animated?: boolean;
}

export interface WebMapOptions {
  center?: MapCoordinate;
  zoom?: number;
  onDoubleClick?: (coordinate: MapCoordinate) => void;
  onMapBackgroundSelect?: () => void;
  onMarkerSelect?: (controlPointId: string) => void;
  onRouteLegSelect?: (routeLegId: string) => void;
  onRouteLegInsert?: (routeLegId: string, coordinate: MapCoordinate) => void;
  onFeaturedRouteControlPointSelect?: (controlPointId: string) => void;
  onFeaturedRouteMarkerSelect?: (markerId: string) => void;
  onChargingStationSelect?: (stationId: string) => void;
  onLoading?: () => void;
  onReady?: () => void;
}

export type WebMapFeaturedRoadStyle = "g219" | "g331" | "g228";

export interface WebMapFeaturedRoad {
  id: string;
  code: string;
  style: WebMapFeaturedRoadStyle;
  path: MapCoordinate[];
  labelPoints: MapCoordinate[];
}

export type WebMapFeaturedRouteControlPointKind = "county-city" | "port" | "scenic";

export interface WebMapFeaturedRouteControlPoint extends MapCoordinate {
  id: string;
  name: string;
  roadCode: string;
  style: WebMapFeaturedRoadStyle;
  kind: WebMapFeaturedRouteControlPointKind;
  selected?: boolean;
}

export interface WebMapFeaturedRouteMarker extends MapCoordinate {
  id: string;
  name: string;
  selected?: boolean;
}

export interface WebMapChargingStation extends MapCoordinate {
  id: string;
  name: string;
  selected?: boolean;
}

export interface WebMapControlPoint extends MapCoordinate {
  id: string;
  name: string;
  order: number;
  /** 规划页指定角色，导入核对等场景仍使用完整编号标签。 */
  role?: "start" | "waypoint" | "end";
  labelSide?: "left" | "right";
  selected?: boolean;
}

export interface RouteRoadSection {
  name: string;
  path: MapCoordinate[];
}

export interface WebMapRouteLeg {
  id: string;
  path: MapCoordinate[];
  roadSections?: RouteRoadSection[];
  isReturn?: boolean;
  selected?: boolean;
  stale?: boolean;
  failed?: boolean;
}

export interface WebMapRouteLegInsertion {
  routeLegId: string;
  from: MapCoordinate;
  to: MapCoordinate;
  coordinate: MapCoordinate;
}

export interface PlaceCandidate {
  id: string;
  name: string;
  address: string;
  coordinate: MapCoordinate;
}

export type DrivingStrategy = "recommend" | "highway" | "avoid-highway";

export type RouteTravelMode = "driving" | "cycling" | "walking";
export type RouteLegTravelModes = Readonly<Record<string, RouteTravelMode>>;

export type WebMapProvider = "amap" | "tencent";

export interface DrivingRouteLeg {
  id: string;
  fromControlPointId: string;
  toControlPointId: string;
  distanceMeters: number;
  durationMinutes: number;
  trafficLightCount: number | null;
  path: MapCoordinate[];
  roadSections?: RouteRoadSection[];
  travelMode?: RouteTravelMode;
}

export type DrivingRouteScope = "one-way" | "round-trip";

export interface DrivingRoute {
  scope: DrivingRouteScope;
  strategy: DrivingStrategy;
  legs: DrivingRouteLeg[];
  distanceMeters: number;
  durationMinutes: number;
  trafficLightCount: number | null;
}

export type ClosedDrivingRoute = DrivingRoute;

export interface WebMapCanvas {
  setElevationHighlight(paths: MapCoordinate[][]): void;
  setElevationPosition(coordinate: MapCoordinate | null): void;
  setControlPoints(controlPoints: WebMapControlPoint[]): void;
  setRouteLegs(routeLegs: WebMapRouteLeg[]): void;
  setRouteLegInsertion(insertion: WebMapRouteLegInsertion | null): void;
  setFeaturedRoads(roads: WebMapFeaturedRoad[]): void;
  setFeaturedRouteControlPoints(controlPoints: WebMapFeaturedRouteControlPoint[]): void;
  setFeaturedRouteMarkers(markers: WebMapFeaturedRouteMarker[]): void;
  setChargingStations(stations: WebMapChargingStation[]): void;
  setUserLocation(location: WebMapLocation | null): void;
  setCenter(center: MapCoordinate): void;
  focusCoordinate(coordinate: MapCoordinate, padding: WebMapViewportPadding): void;
  setView(center: MapCoordinate, zoom: number): void;
  containsCoordinates(
    coordinates: MapCoordinate[],
    padding: WebMapViewportPadding,
  ): boolean;
  fitCoordinates(coordinates: MapCoordinate[], options?: WebMapFitOptions): void;
  zoomBy(delta: number): void;
  locate(): Promise<WebMapLocation>;
  destroy(): void;
}

export interface WebMapAdapter {
  readonly provider: WebMapProvider;
  createMap(container: HTMLElement, options?: WebMapOptions): WebMapCanvas;
  resolveAuthorizedLocation(): Promise<MapCoordinate | null>;
  resolveCurrentLocation(): Promise<WebMapLocation>;
  searchPlaces(keyword: string): Promise<PlaceCandidate[]>;
  reverseGeocode(coordinate: MapCoordinate): Promise<{
    name: string;
    address: string;
  }>;
  calculateDrivingRoute(
    controlPoints: Array<MapCoordinate & { id: string }>,
    strategy: DrivingStrategy,
    scope: DrivingRouteScope,
    signal?: AbortSignal,
  ): Promise<DrivingRoute>;
  clearRouteCache?(planId?: string): void;
  calculateRoute(
    controlPoints: Array<MapCoordinate & { id: string }>,
    strategy: DrivingStrategy,
    scope: DrivingRouteScope,
    travelModes: RouteLegTravelModes,
    signal?: AbortSignal,
    shareToken?: string,
    cacheScope?: import("./route-leg-cache").RouteCacheScope,
  ): Promise<DrivingRoute>;
  calculateClosedDrivingRoute(
    controlPoints: Array<MapCoordinate & { id: string }>,
    strategy: DrivingStrategy,
    signal?: AbortSignal,
  ): Promise<ClosedDrivingRoute>;
}

export interface AmapWebAdapterOptions {
  key: string;
  serviceHost?: string;
}

export interface TencentMapWebAdapterOptions {
  key: string;
}

export class TencentMapWebError extends Error {
  constructor(
    message: string,
    readonly code: "MISSING_KEY" | "LOAD_FAILED" | "SERVICE_FAILED" | "INVALID_RESULT",
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "TencentMapWebError";
  }
}

export class AmapWebError extends Error {
  constructor(
    message: string,
    readonly code: "MISSING_KEY" | "LOAD_FAILED" | "SERVICE_FAILED" | "INVALID_RESULT",
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "AmapWebError";
  }
}
