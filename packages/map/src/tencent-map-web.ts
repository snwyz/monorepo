import type {
  ClosedDrivingRoute,
  DrivingRoute,
  DrivingRouteScope,
  DrivingRouteLeg,
  DrivingStrategy,
  RouteLegTravelModes,
  MapCoordinate,
  PlaceCandidate,
  TencentMapWebAdapterOptions,
  WebMapCanvas,
  WebMapChargingStation,
  WebMapControlPoint,
  WebMapFeaturedRoad,
  WebMapFeaturedRouteControlPoint,
  WebMapFeaturedRouteMarker,
  WebMapAdapter,
  WebMapLocation,
  WebMapOptions,
  WebMapRouteLeg,
  WebMapRouteLegInsertion,
  WebMapViewportPadding,
} from "./web-types";
import { TencentMapWebError } from "./web-types";
import { RouteLegCache, sharedLegExpiry, type RouteCacheScope } from "./route-leg-cache";
import { createControlPointLabelVisual } from "./control-point-label";
import { createChargingStationMarkerVisual } from "./charging-station-marker";
import {
  createFeaturedControlPointLabelVisual,
  createFeaturedMarkerVisual,
  createFeaturedRoadLabelVisual,
  featuredRoadColor,
} from "./featured-route-label";
import { mapOverlayColors, getPlannedRouteStrokeWidths } from "./map-overlay-style";
import {
  areCoordinatesInsideViewport,
  getCoordinateBounds,
  getCoordinateFitView,
  getPaddedMapCenter,
  isValidMapCoordinate,
} from "./web-viewport";

import { getTencentRoadPath, mergeRoadSections, selectRoadLabels } from "./route-road-label";

interface TencentLatLng {
  getLat(): number;
  getLng(): number;
}

interface TencentWebServiceLocation {
  lat: number;
  lng: number;
}

interface TencentMapInstance {
  on(event: string, handler: (event: TencentMapEvent) => void): void;
  off(event: string, handler: (event: TencentMapEvent) => void): void;
  setCenter(center: TencentLatLng): void;
  setDoubleClickZoom(enabled: boolean): void;
  setDraggable(draggable: boolean): void;
  setZoom(zoom: number): void;
  getZoom(): number;
  getCenter(): TencentLatLng;
  projectToContainer?(coordinate: TencentLatLng): { x: number; y: number };
  fitBounds(bounds: unknown, options?: { padding?: number; duration?: number }): void;
  destroy(): void;
}

interface TencentMapEvent {
  latLng?: TencentLatLng;
  geometry?: { id?: string };
  originalEvent?: {
    preventDefault?(): void;
    stopPropagation?(): void;
  };
}

interface TencentOverlay {
  on?(event: string, handler: (event: TencentMapEvent) => void): void;
  off?(event: string, handler: (event: TencentMapEvent) => void): void;
  setMap?(map: TencentMapInstance | null): void;
  setGeometries(geometries: unknown[]): void;
  setStyles?(styles: Record<string, unknown>): void;
}

interface TencentSuggestionItem {
  id?: string;
  title?: string;
  address?: string;
  city?: string;
  district?: string;
  location?: TencentWebServiceLocation;
}

interface TencentDrivingRoute {
  distance?: number;
  duration?: number;
  traffic_light_count?: number;
  polyline?: number[];
  steps?: Array<{ road_name?: unknown; polyline_idx?: number[] }>;
}

interface TencentWebServiceResponse {
  status?: number;
  message?: string;
}

interface TencentMapNamespace {
  LatLng: new (latitude: number, longitude: number) => TencentLatLng;
  LatLngBounds: new (southwest: TencentLatLng, northeast: TencentLatLng) => unknown;
  Map: new (
    container: HTMLElement,
    options: Record<string, unknown>,
  ) => TencentMapInstance;
  MarkerStyle: new (options: Record<string, unknown>) => unknown;
  PolylineStyle: new (options: Record<string, unknown>) => unknown;
  MultiMarker: new (options: Record<string, unknown>) => TencentOverlay;
  MultiPolyline: new (options: Record<string, unknown>) => TencentOverlay;
}

declare global {
  interface Window {
    TMap?: TencentMapNamespace;
  }
}

const SDK_ID = "roadbook-tencent-map-web-sdk";
const MAX_PRECISE_LOCATION_ACCURACY_METERS = 50_000;
let sdkPromise: Promise<TencentMapNamespace> | null = null;

function toCoordinate(value: TencentLatLng): MapCoordinate {
  return { latitude: value.getLat(), longitude: value.getLng() };
}

function toWebServiceCoordinate(value: TencentWebServiceLocation): MapCoordinate {
  return { latitude: value.lat, longitude: value.lng };
}

async function requestTencentMapProxy<T extends TencentWebServiceResponse>(url: string, signal?: AbortSignal, shareToken?: string, onExpiry?: (expiresAt: number) => void) {
  const startedAt = Date.now();
  const response = await fetch(url, { cache: "no-store", signal,
    ...(shareToken ? { headers: { "X-Route-Share": shareToken }, redirect: "error" as const } : {}),
  });
  if (shareToken) onExpiry?.(sharedLegExpiry(response, startedAt));
  const payload = await response.json() as T;
  if (!response.ok || (payload.status !== undefined && payload.status !== 0)) {
    throw payload;
  }
  return payload;
}

function decodeTencentPolyline(polyline: number[] | undefined): MapCoordinate[] {
  if (!polyline || polyline.length < 4 || polyline.length % 2 !== 0) return [];
  const decoded = [...polyline];
  for (let index = 2; index < decoded.length; index += 1) {
    decoded[index] = decoded[index - 2] + decoded[index] / 1_000_000;
  }
  const coordinates: MapCoordinate[] = [];
  for (let index = 0; index < decoded.length; index += 2) {
    coordinates.push({
      latitude: decoded[index],
      longitude: decoded[index + 1],
    });
  }
  return coordinates;
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));
}

function locationDebug(
  level: "info" | "warn" | "error",
  stage: string,
  details: unknown = {},
) {
  if (typeof window === "undefined") return;
  if (!["localhost", "127.0.0.1"].includes(window.location.hostname)) return;
  console[level](`[roadbook/map][location] ${stage}`, details);
}

function debugError(error: unknown) {
  if (error instanceof TencentMapWebError) {
    const cause = error.cause;
    const causeCode = cause && typeof cause === "object" && "code" in cause
      && typeof cause.code === "number" ? cause.code : undefined;
    return { name: error.name, message: error.message, code: error.code, causeCode };
  }
  return error instanceof Error
    ? { name: error.name, message: error.message }
    : { value: String(error) };
}

function describeTencentServiceError(error: unknown) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const result = error as { message?: unknown; status?: unknown };
    const message = typeof result.message === "string" ? result.message : "服务暂不可用";
    return result.status === undefined ? message : `${message}（状态码 ${String(result.status)}）`;
  }
  return "服务暂不可用";
}

function locationMarkerSvg() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="${mapOverlayColors.location}" fill-opacity=".18"/><circle cx="16" cy="16" r="8" fill="${mapOverlayColors.location}" stroke="${mapOverlayColors.surface}" stroke-width="3"/></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function routeLegInsertionHandleSvg() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" fill="%23ffffff" stroke="%230a0a0a" stroke-width="2"/><path d="M16 8v16M8 16h16M16 8l-3 3m3-3 3 3M24 16l-3-3m3 3-3 3M16 24l-3-3m3 3 3-3M8 16l3-3m-3 3 3 3" fill="none" stroke="%230a0a0a" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return `data:image/svg+xml,${svg}`;
}

class TencentMapCanvasImpl implements WebMapCanvas {
  private readonly elevationHighlightLayer: TencentOverlay;
  private readonly elevationPositionLayer: TencentOverlay;
  private readonly featuredRoadOutlineLayer: TencentOverlay;
  private readonly featuredRoadLayer: TencentOverlay;
  private readonly featuredRoadLabelLayer: TencentOverlay;
  private readonly featuredControlPointLayer: TencentOverlay;
  private readonly featuredMarkerLayer: TencentOverlay;
  private readonly chargingStationLayer: TencentOverlay;
  private readonly controlPointLayer: TencentOverlay;
  private readonly userLocationLayer: TencentOverlay;
  private readonly routeOutlineLayer: TencentOverlay;
  private readonly routeCoreLayer: TencentOverlay;
  private readonly routeLayer: TencentOverlay;
  private readonly selectedRouteOutlineLayer: TencentOverlay;
  private readonly selectedRouteLayer: TencentOverlay;
  private readonly selectedRouteCoreLayer: TencentOverlay;
  private readonly roadLabelLayer: TencentOverlay;
  private roadLabelSignature = "";
  private roadLabelLegs: WebMapRouteLeg[] = [];
  private roadLabelPoints: WebMapControlPoint[] = [];
  private readonly roadLabelsChangedHandler = () => {
    this.updateRouteStrokeWidths();
    this.updateRoadLabels();
  };
  private routeStrokeSignature = "";
  private readonly routeLegInsertionOutlineLayer: TencentOverlay;
  private readonly routeLegInsertionGuideLayer: TencentOverlay;
  private readonly routeLegInsertionHandleLayer: TencentOverlay;
  private readonly onDoubleClick?: (coordinate: MapCoordinate) => void;
  private readonly onMapBackgroundSelect?: () => void;
  private readonly onMarkerSelect?: (controlPointId: string) => void;
  private readonly onRouteLegSelect?: (routeLegId: string) => void;
  private readonly onRouteLegInsert?: (
    routeLegId: string,
    coordinate: MapCoordinate,
  ) => void;
  private readonly onFeaturedRouteControlPointSelect?: (controlPointId: string) => void;
  private readonly onFeaturedRouteMarkerSelect?: (markerId: string) => void;
  private readonly onChargingStationSelect?: (stationId: string) => void;
  private readonly onLoading?: () => void;
  private readonly onReady?: () => void;
  private routeLegInsertion: WebMapRouteLegInsertion | null = null;
  private routeLegInsertionCoordinate: MapCoordinate | null = null;
  private isRouteLegInsertionDragging = false;

  private readonly mapReadyHandler = () => {
    locationDebug("info", "map:tilesloaded", {
      zoom: this.map.getZoom(),
    });
    this.onReady?.();
  };

  private beginVisualUpdate() {
    locationDebug("info", "map:visual-update-start");
    this.onLoading?.();
  }

  private readonly doubleClickHandler = (event: TencentMapEvent) => {
    event.originalEvent?.preventDefault?.();
    event.originalEvent?.stopPropagation?.();
    if (event.latLng) this.onDoubleClick?.(toCoordinate(event.latLng));
  };

  private readonly mapClickHandler = () => {
    this.onMapBackgroundSelect?.();
  };

  private readonly markerClickHandler = (event: TencentMapEvent) => {
    if (event.geometry?.id) this.onMarkerSelect?.(event.geometry.id);
  };

  private readonly routeClickHandler = (event: TencentMapEvent) => {
    if (event.geometry?.id) this.onRouteLegSelect?.(event.geometry.id);
  };

  private readonly featuredControlPointClickHandler = (event: TencentMapEvent) => {
    if (event.geometry?.id) this.onFeaturedRouteControlPointSelect?.(event.geometry.id);
  };

  private readonly featuredMarkerClickHandler = (event: TencentMapEvent) => {
    if (event.geometry?.id) this.onFeaturedRouteMarkerSelect?.(event.geometry.id);
  };

  private readonly chargingStationClickHandler = (event: TencentMapEvent) => {
    event.originalEvent?.stopPropagation?.();
    if (event.geometry?.id) this.onChargingStationSelect?.(event.geometry.id);
  };

  private readonly routeLegInsertionDragStartHandler = (event: TencentMapEvent) => {
    if (!this.routeLegInsertion || event.geometry?.id !== "route-leg-insertion-handle") return;
    event.originalEvent?.preventDefault?.();
    event.originalEvent?.stopPropagation?.();
    this.isRouteLegInsertionDragging = true;
    this.map.setDraggable(false);
    if (event.latLng) this.updateRouteLegInsertion(toCoordinate(event.latLng));
  };

  private readonly routeLegInsertionDragMoveHandler = (event: TencentMapEvent) => {
    if (!this.isRouteLegInsertionDragging || !event.latLng) return;
    event.originalEvent?.preventDefault?.();
    event.originalEvent?.stopPropagation?.();
    this.updateRouteLegInsertion(toCoordinate(event.latLng));
  };

  private readonly routeLegInsertionDragEndHandler = (event: TencentMapEvent) => {
    if (!this.isRouteLegInsertionDragging || !this.routeLegInsertion) return;
    if (event.latLng) this.updateRouteLegInsertion(toCoordinate(event.latLng));
    const insertion = this.routeLegInsertion;
    const coordinate = this.routeLegInsertionCoordinate;
    this.isRouteLegInsertionDragging = false;
    this.map.setDraggable(true);
    if (coordinate) this.onRouteLegInsert?.(insertion.routeLegId, coordinate);
  };

  constructor(
    private readonly tmap: TencentMapNamespace,
    private readonly map: TencentMapInstance,
    private readonly container: HTMLElement,
    private readonly resolveCurrentLocation: () => Promise<WebMapLocation>,
    options: WebMapOptions,
  ) {
    this.onDoubleClick = options.onDoubleClick;
    this.onMapBackgroundSelect = options.onMapBackgroundSelect;
    this.onChargingStationSelect = options.onChargingStationSelect;
    this.onMarkerSelect = options.onMarkerSelect;
    this.onRouteLegSelect = options.onRouteLegSelect;
    this.onRouteLegInsert = options.onRouteLegInsert;
    this.onFeaturedRouteControlPointSelect = options.onFeaturedRouteControlPointSelect;
    this.onFeaturedRouteMarkerSelect = options.onFeaturedRouteMarkerSelect;
    this.onLoading = options.onLoading;
    this.onReady = options.onReady;
    this.beginVisualUpdate();
    this.featuredRoadOutlineLayer = new tmap.MultiPolyline({
      map,
      zIndex: 24,
      disableInteractive: true,
      styles: {
        outline: new tmap.PolylineStyle({
          color: "#ffffff",
          width: 10,
          lineCap: "round",
        }),
      },
      geometries: [],
    });
    this.featuredRoadLayer = new tmap.MultiPolyline({
      map,
      zIndex: 28,
      disableInteractive: true,
      styles: {
        g219: new tmap.PolylineStyle({
          color: featuredRoadColor("g219"),
          width: 6,
          lineCap: "round",
        }),
        g331: new tmap.PolylineStyle({
          color: featuredRoadColor("g331"),
          width: 6,
          lineCap: "round",
        }),
        g228: new tmap.PolylineStyle({
          color: featuredRoadColor("g228"),
          width: 6,
          lineCap: "round",
        }),
      },
      geometries: [],
    });
    this.featuredRoadLabelLayer = new tmap.MultiMarker({
      map,
      zIndex: 106,
      minZoom: 2,
      maxZoom: 6.99,
      disableInteractive: true,
      styles: {},
      geometries: [],
    });
    this.featuredControlPointLayer = new tmap.MultiMarker({
      map,
      zIndex: 108,
      minZoom: 7,
      maxZoom: 20,
      isStopPropagation: true,
      styles: {},
      geometries: [],
    });
    this.featuredMarkerLayer = new tmap.MultiMarker({
      map,
      zIndex: 112,
      isStopPropagation: true,
      styles: {},
      geometries: [],
    });
    this.chargingStationLayer = new tmap.MultiMarker({
      map, zIndex: 125, isStopPropagation: true, styles: {}, geometries: [],
    });
    this.controlPointLayer = new tmap.MultiMarker({
      map,
      isStopPropagation: true,
      styles: {},
      geometries: [],
    });
    const routeStyles = this.createRouteStyles();
    this.routeOutlineLayer = new tmap.MultiPolyline({
      map,
      zIndex: 40,
      disableInteractive: true,
      styles: routeStyles.outline,
      geometries: [],
    });
    this.routeLayer = new tmap.MultiPolyline({
      map,
      zIndex: 60,
      isStopPropagation: true,
      styles: routeStyles.boundary,
      geometries: [],
    });
    this.routeCoreLayer = new tmap.MultiPolyline({
      map,
      zIndex: 65,
      disableInteractive: true,
      styles: routeStyles.core,
      geometries: [],
    });
    this.selectedRouteOutlineLayer = new tmap.MultiPolyline({ map, zIndex: 70, disableInteractive: true, styles: routeStyles.outline, geometries: [] });
    this.selectedRouteLayer = new tmap.MultiPolyline({ map, zIndex: 74, isStopPropagation: true, styles: routeStyles.boundary, geometries: [] });
    this.selectedRouteCoreLayer = new tmap.MultiPolyline({ map, zIndex: 76, disableInteractive: true, styles: routeStyles.core, geometries: [] });
    this.roadLabelLayer = new tmap.MultiMarker({
      map, zIndex: 79, disableInteractive: true, styles: {}, geometries: [],
    });
    map.on("idle", this.roadLabelsChangedHandler);
    map.on("panend", this.roadLabelsChangedHandler);
    map.on("resize", this.roadLabelsChangedHandler);
    this.routeLegInsertionOutlineLayer = new tmap.MultiPolyline({
      map,
      zIndex: 80,
      disableInteractive: true,
      styles: {
        insertionOutline: new tmap.PolylineStyle({
          color: "#ffffff",
          width: 7,
          lineCap: "round",
        }),
      },
      geometries: [],
    });
    this.routeLegInsertionGuideLayer = new tmap.MultiPolyline({
      map,
      zIndex: 90,
      disableInteractive: true,
      styles: {
        insertionGuide: new tmap.PolylineStyle({
          color: "#8a8a8a",
          width: 3,
          lineCap: "round",
          dashArray: [6, 6],
        }),
      },
      geometries: [],
    });
    this.routeLegInsertionHandleLayer = new tmap.MultiMarker({
      map,
      zIndex: 140,
      isStopPropagation: true,
      styles: {
        insertionHandle: new tmap.MarkerStyle({
          width: 32,
          height: 32,
          anchor: { x: 16, y: 16 },
          src: routeLegInsertionHandleSvg(),
        }),
      },
      geometries: [],
    });
    this.userLocationLayer = new tmap.MultiMarker({
      map,
      disableInteractive: true,
      styles: {
        loc_icon: new tmap.MarkerStyle({
          width: 32,
          height: 32,
          anchor: { x: 16, y: 16 },
          src: locationMarkerSvg(),
        }),
      },
      geometries: [],
    });
    this.elevationHighlightLayer = new tmap.MultiPolyline({
      map, zIndex: 135, disableInteractive: true,
      styles: {
        outline: new tmap.PolylineStyle({ color: mapOverlayColors.surface, width: 10, lineCap: "round" }),
        line: new tmap.PolylineStyle({ color: mapOverlayColors.routeBoundary, width: 5, lineCap: "round" }),
      }, geometries: [],
    });
    this.elevationPositionLayer = new tmap.MultiMarker({
      map, zIndex: 170, disableInteractive: true,
      styles: { position: new tmap.MarkerStyle({ width: 32, height: 32, anchor: { x: 16, y: 16 }, src: locationMarkerSvg() }) }, geometries: [],
    });
    map.on("dblclick", this.doubleClickHandler);
    map.on("click", this.mapClickHandler);
    map.on("tilesloaded", this.mapReadyHandler);
    this.controlPointLayer.on?.("click", this.markerClickHandler);
    this.featuredControlPointLayer.on?.("click", this.featuredControlPointClickHandler);
    this.featuredMarkerLayer.on?.("click", this.featuredMarkerClickHandler);
    this.chargingStationLayer.on?.("click", this.chargingStationClickHandler);
    this.routeLayer.on?.("click", this.routeClickHandler);
    this.selectedRouteLayer.on?.("click", this.routeClickHandler);
    this.routeLegInsertionHandleLayer.on?.(
      "mousedown",
      this.routeLegInsertionDragStartHandler,
    );
    this.routeLegInsertionHandleLayer.on?.(
      "touchstart",
      this.routeLegInsertionDragStartHandler,
    );
    this.routeLegInsertionHandleLayer.on?.(
      "mousemove",
      this.routeLegInsertionDragMoveHandler,
    );
    this.routeLegInsertionHandleLayer.on?.(
      "touchmove",
      this.routeLegInsertionDragMoveHandler,
    );
    this.routeLegInsertionHandleLayer.on?.(
      "mouseup",
      this.routeLegInsertionDragEndHandler,
    );
    this.routeLegInsertionHandleLayer.on?.(
      "touchend",
      this.routeLegInsertionDragEndHandler,
    );
    map.on("mousemove", this.routeLegInsertionDragMoveHandler);
    map.on("touchmove", this.routeLegInsertionDragMoveHandler);
    map.on("mouseup", this.routeLegInsertionDragEndHandler);
    map.on("touchend", this.routeLegInsertionDragEndHandler);
  }

  setControlPoints(controlPoints: WebMapControlPoint[]) {
    this.roadLabelPoints = controlPoints;
    this.updateRoadLabels();
    const styles: Record<string, unknown> = {};
    const geometries = controlPoints.map((point) => {
      const styleId = `label-${point.id}-${point.selected ? "selected" : "normal"}`;
      const visual = createControlPointLabelVisual(point);
      styles[styleId] = new this.tmap.MarkerStyle({
        width: visual.width,
        height: visual.height,
        anchor: visual.anchor,
        src: visual.source,
      });
      return {
        id: point.id,
        styleId,
        position: new this.tmap.LatLng(point.latitude, point.longitude),
      };
    });
    this.controlPointLayer.setStyles?.(styles);
    this.controlPointLayer.setGeometries(geometries);
  }

  setFeaturedRoads(roads: WebMapFeaturedRoad[]) {
    const validRoads = roads.filter((road) => road.path.length > 1);
    this.featuredRoadOutlineLayer.setGeometries(validRoads.map((road) => ({
      id: `${road.id}-outline`,
      styleId: "outline",
      paths: road.path.map(
        (point) => new this.tmap.LatLng(point.latitude, point.longitude),
      ),
    })));
    this.featuredRoadLayer.setGeometries(validRoads.map((road) => ({
      id: road.id,
      styleId: road.style,
      paths: road.path.map(
        (point) => new this.tmap.LatLng(point.latitude, point.longitude),
      ),
    })));
    const styles: Record<string, unknown> = {};
    const labelGeometries = validRoads.flatMap((road) => {
      const styleId = `featured-road-label-${road.code}`;
      const visual = createFeaturedRoadLabelVisual(road);
      styles[styleId] = new this.tmap.MarkerStyle({
        width: visual.width,
        height: visual.height,
        anchor: visual.anchor,
        src: visual.source,
      });
      return road.labelPoints.map((point, index) => ({
        id: `${road.id}-label-${index + 1}`,
        styleId,
        position: new this.tmap.LatLng(point.latitude, point.longitude),
      }));
    });
    this.featuredRoadLabelLayer.setStyles?.(styles);
    this.featuredRoadLabelLayer.setGeometries(labelGeometries);
  }

  setFeaturedRouteControlPoints(controlPoints: WebMapFeaturedRouteControlPoint[]) {
    const styles: Record<string, unknown> = {};
    const geometries = controlPoints.map((point) => {
      const styleId = `featured-control-${point.id}-${point.selected ? "selected" : "normal"}`;
      const visual = createFeaturedControlPointLabelVisual(point);
      styles[styleId] = new this.tmap.MarkerStyle({
        width: visual.width,
        height: visual.height,
        anchor: visual.anchor,
        src: visual.source,
      });
      return {
        id: point.id,
        styleId,
        position: new this.tmap.LatLng(point.latitude, point.longitude),
      };
    });
    this.featuredControlPointLayer.setStyles?.(styles);
    this.featuredControlPointLayer.setGeometries(geometries);
  }

  setFeaturedRouteMarkers(markers: WebMapFeaturedRouteMarker[]) {
    const styles: Record<string, unknown> = {};
    const geometries = markers.map((marker) => {
      const styleId = `featured-marker-${marker.id}-${marker.selected ? "selected" : "normal"}`;
      const visual = createFeaturedMarkerVisual(marker);
      styles[styleId] = new this.tmap.MarkerStyle({
        width: visual.width,
        height: visual.height,
        anchor: visual.anchor,
        src: visual.source,
      });
      return {
        id: marker.id,
        styleId,
        position: new this.tmap.LatLng(marker.latitude, marker.longitude),
      };
    });
    this.featuredMarkerLayer.setStyles?.(styles);
    this.featuredMarkerLayer.setGeometries(geometries);
  }

  setChargingStations(stations: WebMapChargingStation[]) {
    const styles: Record<string, unknown> = {};
    for (const selected of [false, true]) {
      const visual = createChargingStationMarkerVisual(selected);
      styles[selected ? "selected" : "normal"] = new this.tmap.MarkerStyle({
        width: visual.width, height: visual.height, anchor: visual.anchor, src: visual.source,
      });
    }
    this.chargingStationLayer.setStyles?.(styles);
    this.chargingStationLayer.setGeometries(stations.map((station) => ({
      id: station.id, styleId: station.selected ? "selected" : "normal",
      position: new this.tmap.LatLng(station.latitude, station.longitude),
    })));
  }

  setElevationHighlight(paths: MapCoordinate[][]) {
    this.elevationHighlightLayer.setGeometries(paths.filter((path) => path.length > 1).flatMap((path, index) => {
      const positions = path.map((coordinate) => new this.tmap.LatLng(coordinate.latitude, coordinate.longitude));
      return [{ id: `elevation-outline:${index}`, styleId: "outline", paths: positions }, { id: `elevation:${index}`, styleId: "line", paths: positions }];
    }));
  }

  setElevationPosition(coordinate: MapCoordinate | null) {
    this.elevationPositionLayer.setGeometries(coordinate ? [{ id: "elevation-position", styleId: "position", position: new this.tmap.LatLng(coordinate.latitude, coordinate.longitude) }] : []);
  }

  setRouteLegs(routeLegs: WebMapRouteLeg[]) {
    this.roadLabelLegs = routeLegs;
    this.updateRoadLabels();
    // 选中路段最后绘制，与路名的遮挡优先级保持一致。
    const paintedLegs = [...routeLegs].sort((a, b) => Number(Boolean(a.selected)) - Number(Boolean(b.selected)));
    const outline = paintedLegs
      .filter((leg) => leg.path.length > 1)
      .map((leg) => ({
        id: leg.id,
        styleId: leg.failed || leg.stale
          ? "outlineStatus"
          : leg.selected
            ? "outlineSelected"
            : "outline",
        paths: leg.path.map(
          (point) => new this.tmap.LatLng(point.latitude, point.longitude),
        ),
      }));
    const routes = paintedLegs
      .filter((leg) => leg.path.length > 1)
      .map((leg) => ({
        id: leg.id,
        styleId: leg.failed
          ? "failed"
          : leg.stale
            ? "stale"
            : leg.isReturn
              ? leg.selected ? "returnSelected" : "return"
              : leg.selected ? "selected" : "normal",
        paths: leg.path.map(
          (point) => new this.tmap.LatLng(point.latitude, point.longitude),
        ),
      }));
    const selectedIds = new Set(paintedLegs.filter((leg) => leg.selected).map((leg) => leg.id));
    this.routeOutlineLayer.setGeometries(outline.filter((item) => !selectedIds.has(item.id)));
    this.selectedRouteOutlineLayer.setGeometries(outline.filter((item) => selectedIds.has(item.id)));
    this.routeLayer.setGeometries(routes.filter((item) => !selectedIds.has(item.id)));
    this.selectedRouteLayer.setGeometries(routes.filter((item) => selectedIds.has(item.id)));
    const cores = paintedLegs
      .filter((leg) => leg.path.length > 1 && !leg.failed && !leg.stale)
      .map((leg) => ({
        id: `${leg.id}-core`,
        styleId: leg.isReturn
          ? leg.selected ? "returnSelected" : "return"
          : leg.selected ? "selected" : "normal",
        paths: leg.path.map(
          (point) => new this.tmap.LatLng(point.latitude, point.longitude),
        ),
      }));
    this.routeCoreLayer.setGeometries(cores.filter((item) => !selectedIds.has(item.id.slice(0, -5))));
    this.selectedRouteCoreLayer.setGeometries(cores.filter((item) => selectedIds.has(item.id.slice(0, -5))));
    // 普通线保持可点，选中线三层整体置顶；颜色透明度只用于其他路段退后。
    const styles = this.createRouteStyles();
    this.selectedRouteOutlineLayer.setStyles?.(styles.outline);
    this.selectedRouteLayer.setStyles?.(styles.boundary);
    this.selectedRouteCoreLayer.setStyles?.(styles.core);
    const ordinaryStyles = this.createRouteStyles(selectedIds.size > 0);
    this.routeOutlineLayer.setStyles?.(ordinaryStyles.outline);
    this.routeLayer.setStyles?.(ordinaryStyles.boundary);
    this.routeCoreLayer.setStyles?.(ordinaryStyles.core);
  }

  private createRouteStyles(dimmed = false) {
    const dim = (value: string) => dimmed ? `rgba(${parseInt(value.slice(1, 3), 16)},${parseInt(value.slice(3, 5), 16)},${parseInt(value.slice(5, 7), 16)},0.3)` : value;
    const tmap = this.tmap;
    const strokeWidths = getPlannedRouteStrokeWidths(this.map.getZoom());
    return {
      outline: {
        outline: new tmap.PolylineStyle({
          color: dim(mapOverlayColors.surface),
          width: strokeWidths.normal.outline,
          borderWidth: 0,
        }),
        outlineSelected: new tmap.PolylineStyle({
          color: mapOverlayColors.surface,
          width: strokeWidths.selected.outline,
          borderWidth: 0,
        }),
        outlineStatus: new tmap.PolylineStyle({
          color: mapOverlayColors.surface,
          width: strokeWidths.stale.outline,
          borderWidth: 0,
        }),
      },
      boundary: {
        normal: new tmap.PolylineStyle({
          color: dim(mapOverlayColors.routeBoundary),
          width: strokeWidths.normal.boundary,
          lineCap: "round",
        }),
        selected: new tmap.PolylineStyle({
          color: mapOverlayColors.routeBoundary,
          width: strokeWidths.selected.boundary,
          lineCap: "round",
        }),
        return: new tmap.PolylineStyle({
          color: dim(mapOverlayColors.returnRouteCore),
          width: strokeWidths.normal.boundary,
          lineCap: "round",
        }),
        returnSelected: new tmap.PolylineStyle({
          color: mapOverlayColors.returnRouteCore,
          width: strokeWidths.selected.boundary,
          lineCap: "round",
        }),
        stale: new tmap.PolylineStyle({
          color: mapOverlayColors.staleRoute,
          width: strokeWidths.stale.route,
          dashArray: [8, 6],
        }),
        failed: new tmap.PolylineStyle({
          color: mapOverlayColors.failedRoute,
          width: strokeWidths.failed.route,
          dashArray: [5, 5],
        }),
      },
      core: {
        normal: new tmap.PolylineStyle({
          color: dim(mapOverlayColors.routeCore),
          width: strokeWidths.normal.core,
          lineCap: "round",
          showArrow: false,
          arrowOptions: { width: 6, height: 8, space: 80, animSpeed: 0 },
        }),
        selected: new tmap.PolylineStyle({
          color: mapOverlayColors.routeCore,
          width: strokeWidths.selected.core,
          lineCap: "round",
          showArrow: false,
          arrowOptions: { width: 6, height: 8, space: 80, animSpeed: 0 },
        }),
        return: new tmap.PolylineStyle({
          color: dim(mapOverlayColors.returnRouteCore),
          width: strokeWidths.normal.core,
          lineCap: "round",
          showArrow: false,
          arrowOptions: { width: 6, height: 8, space: 80, animSpeed: 0 },
        }),
        returnSelected: new tmap.PolylineStyle({
          color: mapOverlayColors.returnRouteCore,
          width: strokeWidths.selected.core,
          lineCap: "round",
          showArrow: false,
          arrowOptions: { width: 6, height: 8, space: 80, animSpeed: 0 },
        }),
      },
    };
  }

  private updateRouteStrokeWidths() {
    const signature = JSON.stringify(getPlannedRouteStrokeWidths(this.map.getZoom()));
    if (signature === this.routeStrokeSignature) return;
    this.routeStrokeSignature = signature;
    this.setRouteLegs(this.roadLabelLegs);
  }

  private updateRoadLabels() {
    const labels = selectRoadLabels(this.roadLabelLegs, this.roadLabelPoints, {
      center: toCoordinate(this.map.getCenter()), zoom: this.map.getZoom(),
      width: this.container.clientWidth, height: this.container.clientHeight,
      project: this.map.projectToContainer ? (coordinate) => this.map.projectToContainer!(new this.tmap.LatLng(coordinate.latitude, coordinate.longitude)) : undefined,
    });
    const signature = JSON.stringify(labels.map(({ name, coordinate, angle, isReturn, visual }) => ({ name, coordinate, angle, isReturn, source: visual.source })));
    if (signature === this.roadLabelSignature) return;
    this.roadLabelSignature = signature;
    const styles: Record<string, unknown> = {};
    const geometries = labels.map(({ coordinate, visual, angle }, index) => {
      const id = `road-label-${index}`;
      styles[id] = new this.tmap.MarkerStyle({
        width: visual.width, height: visual.height,
        anchor: visual.anchor, src: visual.source,
        rotate: (360 - angle) % 360,
      });
      return { id, styleId: id, position: new this.tmap.LatLng(coordinate.latitude, coordinate.longitude) };
    });
    this.roadLabelLayer.setGeometries([]);
    this.roadLabelLayer.setStyles?.(styles);
    this.roadLabelLayer.setGeometries(geometries);
  }

  setRouteLegInsertion(insertion: WebMapRouteLegInsertion | null) {
    if (this.isRouteLegInsertionDragging) this.map.setDraggable(true);
    this.isRouteLegInsertionDragging = false;
    this.routeLegInsertion = insertion;
    this.routeLegInsertionCoordinate = insertion?.coordinate ?? null;
    if (!insertion) {
      this.routeLegInsertionOutlineLayer.setGeometries([]);
      this.routeLegInsertionGuideLayer.setGeometries([]);
      this.routeLegInsertionHandleLayer.setGeometries([]);
      return;
    }
    this.updateRouteLegInsertion(insertion.coordinate);
  }

  setUserLocation(location: WebMapLocation | null) {
    if (!location || !isValidMapCoordinate(location.coordinate)) {
      this.userLocationLayer.setGeometries([]);
      locationDebug("info", "map:user-location-cleared");
      return;
    }
    this.userLocationLayer.setGeometries([{
      id: "current-user-location",
      styleId: "loc_icon",
      position: new this.tmap.LatLng(
        location.coordinate.latitude,
        location.coordinate.longitude,
      ),
    }]);
    locationDebug("info", "map:user-location-applied", location);
  }

  focusCoordinate(coordinate: MapCoordinate, padding: WebMapViewportPadding) {
    if (!isValidMapCoordinate(coordinate)) return;
    const zoom = Math.max(13, this.map.getZoom());
    this.setView(getPaddedMapCenter(coordinate, zoom, padding), zoom);
  }

  setCenter(center: MapCoordinate) {
    if (!isValidMapCoordinate(center)) {
      locationDebug("error", "map:set-center-rejected", { center });
      return;
    }
    try {
      this.map.setCenter(new this.tmap.LatLng(center.latitude, center.longitude));
      locationDebug("info", "map:set-center-applied", { center });
    } catch (error) {
      locationDebug("error", "map:set-center-failed", {
        center,
        error: debugError(error),
      });
      throw error;
    }
  }

  setView(center: MapCoordinate, zoom: number) {
    if (!isValidMapCoordinate(center)) {
      locationDebug("error", "map:set-view-rejected", { center, zoom });
      return;
    }
    try {
      this.map.setCenter(new this.tmap.LatLng(center.latitude, center.longitude));
      this.map.setZoom(zoom);
      locationDebug("info", "map:set-view-applied", { center, zoom });
    } catch (error) {
      locationDebug("error", "map:set-view-failed", {
        center,
        zoom,
        error: debugError(error),
      });
      throw error;
    }
  }

  containsCoordinates(
    coordinates: MapCoordinate[],
    padding: WebMapViewportPadding,
  ) {
    const center = this.map.getCenter();
    return areCoordinatesInsideViewport(coordinates, {
      center: toCoordinate(center),
      zoom: this.map.getZoom(),
      width: this.container.clientWidth,
      height: this.container.clientHeight,
    }, padding);
  }

  fitCoordinates(
    coordinates: MapCoordinate[],
    options: Parameters<WebMapCanvas["fitCoordinates"]>[1] = {},
  ) {
    const view = getCoordinateFitView(coordinates, this.container.clientWidth, this.container.clientHeight,
      options.padding ?? { top: 48, right: 48, bottom: 48, left: 48 });
    if (view) {
      this.setView(view.center, view.zoom);
      return;
    }
    const bounds = getCoordinateBounds(coordinates);
    if (!bounds) return;
    if (bounds.validCoordinateCount === 1) {
      this.map.setCenter(
        new this.tmap.LatLng(bounds.southwest.latitude, bounds.southwest.longitude),
      );
      this.map.setZoom(13);
      return;
    }
    const southwest = new this.tmap.LatLng(
      bounds.southwest.latitude,
      bounds.southwest.longitude,
    );
    const northeast = new this.tmap.LatLng(
      bounds.northeast.latitude,
      bounds.northeast.longitude,
    );
    const padding = options.padding ?? { top: 48, right: 48, bottom: 48, left: 48 };
    this.map.fitBounds(new this.tmap.LatLngBounds(southwest, northeast), {
      padding: Math.min(
        96,
        Math.max(padding.top, padding.right, padding.bottom, padding.left),
      ),
      duration: options.animated === false ? 0 : 360,
    });
  }

  zoomBy(delta: number) {
    this.map.setZoom(this.map.getZoom() + delta);
  }

  async locate() {
    locationDebug("info", "map:locate-clicked");
    const result = await this.resolveCurrentLocation();
    locationDebug("info", "map:location-resolved", result);
    if (!isValidMapCoordinate(result.coordinate)) {
      locationDebug("error", "map:location-rejected", result);
      throw new TencentMapWebError("定位结果无效", "INVALID_RESULT");
    }
    this.setUserLocation(result);
    const zoom = result.approximate ? 11 : 14;
    try {
      this.map.setCenter(
        new this.tmap.LatLng(
          result.coordinate.latitude,
          result.coordinate.longitude,
        ),
      );
      this.map.setZoom(zoom);
      locationDebug("info", "map:location-applied", {
        ...result,
        zoom,
      });
    } catch (error) {
      locationDebug("error", "map:location-apply-failed", {
        ...result,
        zoom,
        error: debugError(error),
      });
      throw error;
    }
    return result;
  }

  destroy() {
    this.elevationHighlightLayer.setMap?.(null);
    this.elevationPositionLayer.setMap?.(null);
    if (this.isRouteLegInsertionDragging) this.map.setDraggable(true);
    this.map.off("dblclick", this.doubleClickHandler);
    this.map.off("click", this.mapClickHandler);
    this.map.off("tilesloaded", this.mapReadyHandler);
    this.map.off("idle", this.roadLabelsChangedHandler);
    this.map.off("panend", this.roadLabelsChangedHandler);
    this.map.off("resize", this.roadLabelsChangedHandler);
    this.roadLabelLayer.setMap?.(null);
    this.controlPointLayer.off?.("click", this.markerClickHandler);
    this.featuredControlPointLayer.off?.("click", this.featuredControlPointClickHandler);
    this.featuredMarkerLayer.off?.("click", this.featuredMarkerClickHandler);
    this.chargingStationLayer.off?.("click", this.chargingStationClickHandler);
    this.routeLayer.off?.("click", this.routeClickHandler);
    this.selectedRouteLayer.off?.("click", this.routeClickHandler);
    this.routeLegInsertionHandleLayer.off?.(
      "mousedown",
      this.routeLegInsertionDragStartHandler,
    );
    this.routeLegInsertionHandleLayer.off?.(
      "touchstart",
      this.routeLegInsertionDragStartHandler,
    );
    this.routeLegInsertionHandleLayer.off?.(
      "mousemove",
      this.routeLegInsertionDragMoveHandler,
    );
    this.routeLegInsertionHandleLayer.off?.(
      "touchmove",
      this.routeLegInsertionDragMoveHandler,
    );
    this.routeLegInsertionHandleLayer.off?.(
      "mouseup",
      this.routeLegInsertionDragEndHandler,
    );
    this.routeLegInsertionHandleLayer.off?.(
      "touchend",
      this.routeLegInsertionDragEndHandler,
    );
    this.map.off("mousemove", this.routeLegInsertionDragMoveHandler);
    this.map.off("touchmove", this.routeLegInsertionDragMoveHandler);
    this.map.off("mouseup", this.routeLegInsertionDragEndHandler);
    this.map.off("touchend", this.routeLegInsertionDragEndHandler);
    this.controlPointLayer.setMap?.(null);
    this.featuredRoadOutlineLayer.setMap?.(null);
    this.featuredRoadLayer.setMap?.(null);
    this.featuredRoadLabelLayer.setMap?.(null);
    this.featuredControlPointLayer.setMap?.(null);
    this.featuredMarkerLayer.setMap?.(null);
    this.chargingStationLayer.setMap?.(null);
    this.userLocationLayer.setMap?.(null);
    this.routeOutlineLayer.setMap?.(null);
    this.routeCoreLayer.setMap?.(null);
    this.routeLayer.setMap?.(null);
    this.selectedRouteOutlineLayer.setMap?.(null);
    this.selectedRouteLayer.setMap?.(null);
    this.selectedRouteCoreLayer.setMap?.(null);
    this.routeLegInsertionOutlineLayer.setMap?.(null);
    this.routeLegInsertionGuideLayer.setMap?.(null);
    this.routeLegInsertionHandleLayer.setMap?.(null);
    this.map.destroy();
  }

  private updateRouteLegInsertion(coordinate: MapCoordinate) {
    const insertion = this.routeLegInsertion;
    if (!insertion || !isValidMapCoordinate(coordinate)) return;
    this.routeLegInsertionCoordinate = coordinate;
    const paths = [insertion.from, coordinate, insertion.to].map(
      (point) => new this.tmap.LatLng(point.latitude, point.longitude),
    );
    const geometry = [{
      id: "route-leg-insertion-guide",
      styleId: "insertionGuide",
      paths,
    }];
    this.routeLegInsertionOutlineLayer.setGeometries([{
      ...geometry[0],
      styleId: "insertionOutline",
    }]);
    this.routeLegInsertionGuideLayer.setGeometries(geometry);
    this.routeLegInsertionHandleLayer.setGeometries([{
      id: "route-leg-insertion-handle",
      styleId: "insertionHandle",
      position: new this.tmap.LatLng(coordinate.latitude, coordinate.longitude),
    }]);
  }
}

function loadTencentMapSdk(key: string) {
  if (typeof window === "undefined") {
    return Promise.reject(
      new TencentMapWebError("腾讯地图 Web SDK 只能在浏览器中加载", "LOAD_FAILED"),
    );
  }
  if (window.TMap) return Promise.resolve(window.TMap);
  if (sdkPromise) return sdkPromise;

  sdkPromise = new Promise<TencentMapNamespace>((resolve, reject) => {
    const existing = document.getElementById(SDK_ID) as HTMLScriptElement | null;
    const script = existing ?? document.createElement("script");
    const handleLoad = () => {
      if (window.TMap) resolve(window.TMap);
      else reject(new TencentMapWebError("腾讯地图 SDK 未正确初始化", "LOAD_FAILED"));
    };
    const handleError = (error: unknown) => {
      sdkPromise = null;
      reject(new TencentMapWebError("腾讯地图 SDK 加载失败", "LOAD_FAILED", error));
    };
    script.addEventListener("load", handleLoad, { once: true });
    script.addEventListener("error", handleError, { once: true });
    if (!existing) {
      script.id = SDK_ID;
      script.async = true;
      script.src = `https://map.qq.com/api/gljs?v=1.exp&key=${encodeURIComponent(key)}`;
      document.head.appendChild(script);
    }
  });
  return sdkPromise;
}

export class TencentMapWebAdapter implements WebMapAdapter {
  readonly provider = "tencent" as const;
  private searchLocation: MapCoordinate | null = null;
  private preciseLocation: MapCoordinate | null = null;
  private preciseLocationRequest: Promise<MapCoordinate> | null = null;
  private currentLocation: WebMapLocation | null = null;
  private currentLocationRequest: Promise<WebMapLocation> | null = null;
  private drivingRequestQueue: Promise<void> = Promise.resolve();
  private nextDrivingRequestAt = 0;
  private routeCalculationVersion = 0;
  private readonly routeLegCache = new RouteLegCache();

  private constructor(private readonly tmap: TencentMapNamespace) {}

  static async create(options: TencentMapWebAdapterOptions) {
    if (!options.key.trim()) {
      throw new TencentMapWebError(
        "缺少 NEXT_PUBLIC_TENCENT_MAP_KEY，地图服务尚未启用",
        "MISSING_KEY",
      );
    }
    return new TencentMapWebAdapter(await loadTencentMapSdk(options.key.trim()));
  }

  createMap(container: HTMLElement, options: WebMapOptions = {}): WebMapCanvas {
    const center = options.center ?? { latitude: 34.3416, longitude: 108.9398 };
    locationDebug("info", "map:create", {
      center,
      zoom: options.zoom ?? 11,
    });
    const map = new this.tmap.Map(container, {
      center: new this.tmap.LatLng(center.latitude, center.longitude),
      zoom: options.zoom ?? 11,
      pitch: 0,
      rotation: 0,
      viewMode: "2D",
      showControl: false,
    });
    map.setDoubleClickZoom(false);
    return new TencentMapCanvasImpl(
      this.tmap,
      map,
      container,
      () => this.resolveCurrentLocation(),
      options,
    );
  }

  async resolveInitialLocation(): Promise<MapCoordinate | null> {
    locationDebug("info", "initial:ip-start");
    try {
      const ipLocation = await this.getIpLocation();
      if (!ipLocation) {
        locationDebug("warn", "initial:ip-empty");
        return null;
      }
      this.searchLocation = ipLocation;
      this.currentLocation = { coordinate: ipLocation, approximate: true };
      locationDebug("info", "initial:ip-success", { coordinate: ipLocation });
      return ipLocation;
    } catch (error) {
      locationDebug("error", "initial:ip-failed", { error: debugError(error) });
      return null;
    }
  }

  async resolveAuthorizedLocation(): Promise<MapCoordinate | null> {
    if (!await this.hasGrantedLocationPermission()) {
      locationDebug("info", "authorized:skip-not-granted");
      return null;
    }
    locationDebug("info", "authorized:precise-start");
    try {
      const coordinate = await this.getPreciseLocation();
      this.currentLocation = { coordinate, approximate: false };
      locationDebug("info", "authorized:precise-success", { coordinate });
      return coordinate;
    } catch (error) {
      locationDebug("warn", "authorized:precise-failed", {
        error: debugError(error),
      });
      return null;
    }
  }

  async searchPlaces(keyword: string): Promise<PlaceCandidate[]> {
    const query = keyword.trim();
    if (!query) return [];
    try {
      const params = new URLSearchParams({ q: query });
      if (this.searchLocation) {
        params.set(
          "location",
          `${this.searchLocation.latitude},${this.searchLocation.longitude}`,
        );
      }
      const response = await requestTencentMapProxy<TencentWebServiceResponse & {
        data?: TencentSuggestionItem[];
        result?: { data?: TencentSuggestionItem[] };
      }>(`/api/tencent-map/suggestion?${params.toString()}`);
      const data = response.data ?? response.result?.data ?? [];
      return data.flatMap((item, index) => {
        if (!item.location) return [];
        return [{
          id: item.id ?? `${query}-${index}`,
          name: item.title ?? "未命名地点",
          address: item.address || [item.city, item.district].filter(Boolean).join(" · ") || "地址暂缺",
          coordinate: toWebServiceCoordinate(item.location),
        }];
      });
    } catch (error) {
      const detail = describeTencentServiceError(error);
      throw new TencentMapWebError(`地点搜索失败：${detail}`, "SERVICE_FAILED", error);
    }
  }

  async reverseGeocode(coordinate: MapCoordinate) {
    try {
      const params = new URLSearchParams({
        location: `${coordinate.latitude},${coordinate.longitude}`,
      });
      const response = await requestTencentMapProxy<TencentWebServiceResponse & {
        result?: {
          address?: string;
          formatted_addresses?: { recommend?: string };
        };
      }>(`/api/tencent-map/reverse-geocode?${params.toString()}`);
      const result = response.result;
      return {
        name: result?.formatted_addresses?.recommend || result?.address || "地图选点",
        address: result?.address || "未识别地址",
      };
    } catch {
      return { name: "地图选点", address: "未识别地址" };
    }
  }

  async calculateClosedDrivingRoute(
    controlPoints: Array<MapCoordinate & { id: string }>,
    strategy: DrivingStrategy,
    signal?: AbortSignal,
  ): Promise<ClosedDrivingRoute> {
    return this.calculateDrivingRoute(controlPoints, strategy, "round-trip", signal);
  }

  async calculateDrivingRoute(
    controlPoints: Array<MapCoordinate & { id: string }>,
    strategy: DrivingStrategy,
    scope: DrivingRouteScope,
    signal?: AbortSignal,
  ): Promise<DrivingRoute> {
    return this.calculateRoute(controlPoints, strategy, scope, {}, signal);
  }

  clearRouteCache(planId?: string) { this.routeLegCache.clear(planId); }

  async calculateRoute(
    controlPoints: Array<MapCoordinate & { id: string }>,
    strategy: DrivingStrategy,
    scope: DrivingRouteScope,
    travelModes: RouteLegTravelModes,
    signal?: AbortSignal,
    shareToken?: string,
    cacheScope?: RouteCacheScope,
  ): Promise<DrivingRoute> {
    if (controlPoints.length < 2) {
      throw new TencentMapWebError("至少需要两个控制点", "INVALID_RESULT");
    }
    if (strategy === "highway" && controlPoints.slice(0, scope === "round-trip" ? controlPoints.length : -1).some((from, index) => (travelModes[`${from.id}:${controlPoints[(index + 1) % controlPoints.length].id}`] ?? "driving") === "driving")) {
      throw new TencentMapWebError("当前腾讯地图接口不支持高速优先，请切换高德地图，或选择不走高速。", "SERVICE_FAILED");
    }
    const policyByStrategy: Record<Exclude<DrivingStrategy, "highway">, string> = {
      recommend: "LEAST_TIME,REAL_TRAFFIC",
      "avoid-highway": "LEAST_TIME,AVOID_HIGHWAY",
    };
    const calculationVersion = ++this.routeCalculationVersion;
    const connections = controlPoints
      .slice(0, scope === "round-trip" ? controlPoints.length : -1)
      .map((from, index) => ({
        from,
        to: controlPoints[(index + 1) % controlPoints.length],
        index,
      }));

    try {
      const legs: DrivingRouteLeg[] = [];
      for (const { from, to, index } of connections) {
        const travelMode = travelModes[`${from.id}:${to.id}`] ?? "driving";
        if (signal?.aborted) throw new Error("路线计算已取消");
        if (calculationVersion !== this.routeCalculationVersion) {
          throw new Error("路线计算已被更新");
        }
        const cache = cacheScope?.cache ?? this.routeLegCache;
        const cacheKey = cache.key(from, to, strategy, travelMode, "tencent-map", cacheScope?.planId);
        let expiresAt: number | undefined;
        const cachedLeg = cache.get(cacheKey);
        if (cachedLeg) { legs.push(cachedLeg); continue; }
        const params = new URLSearchParams({
          from: `${from.latitude},${from.longitude}`,
          to: `${to.latitude},${to.longitude}`,
          mode: travelMode,
          ...(travelMode === "driving" ? { policy: policyByStrategy[strategy as Exclude<DrivingStrategy, "highway">] } : {}),
        });
        const response = await this.scheduleDrivingRequest(() =>
          requestTencentMapProxy<TencentWebServiceResponse & {
            result?: { routes?: TencentDrivingRoute[] };
          }>(`/api/tencent-map/route?${params.toString()}`, signal, shareToken, expiry => { expiresAt = expiry; }),
          signal,
        );
        if (signal?.aborted) throw new Error("路线计算已取消");
        const route = response.result?.routes?.[0];
        if (!route) {
          throw new Error(`第 ${index + 1} 段没有返回路线`);
        }
        const path = decodeTencentPolyline(route.polyline);
        if (path.length < 2) {
          throw new Error(`第 ${index + 1} 段没有返回有效路线`);
        }
        legs.push({
          id: `${from.id}:${to.id}`,
          fromControlPointId: from.id,
          toControlPointId: to.id,
          distanceMeters: route.distance ?? 0,
          durationMinutes: route.duration ?? 0,
          travelMode,
          trafficLightCount: travelMode === "driving" ? route.traffic_light_count ?? null : null,
          path,
          roadSections: mergeRoadSections((route.steps ?? []).map((step, index, steps) => ({
            name: step.road_name, path: getTencentRoadPath(path, step.polyline_idx),
            // 腾讯相邻步骤可不共享端点，以原始索引连续性确认同一路径上的连接。
            connectsToPrevious: step.polyline_idx?.[0] === (steps[index - 1]?.polyline_idx?.[1] ?? -2) + 1,
          }))),
        });
        cache.put(cacheKey, legs[legs.length - 1], cacheScope?.planId, expiresAt);
      }
      const lightCounts = legs.map((leg) => leg.trafficLightCount);
      return {
        scope,
        strategy,
        legs,
        distanceMeters: legs.reduce((sum, leg) => sum + leg.distanceMeters, 0),
        durationMinutes: legs.reduce((sum, leg) => sum + leg.durationMinutes, 0),
        trafficLightCount: lightCounts.every((value) => value !== null)
          ? lightCounts.reduce<number>((sum, value) => sum + (value ?? 0), 0)
          : null,
      };
    } catch (error) {
      const detail = describeTencentServiceError(error)
        .replace(/^闭合路线计算失败[：:]\s*/, "");
      throw new TencentMapWebError(
        `${scope === "round-trip" ? "往返" : "单程"}路线计算失败：${detail}`,
        "SERVICE_FAILED",
        error,
      );
    }
  }

  async resolveCurrentLocation(): Promise<WebMapLocation> {
    if (this.currentLocation && !this.currentLocation.approximate) {
      locationDebug("info", "locate:cache-hit-precise", this.currentLocation);
      return this.currentLocation;
    }
    if (this.currentLocationRequest) {
      locationDebug("info", "locate:reuse-pending-request");
      return this.currentLocationRequest;
    }
    const approximateFallback = this.currentLocation?.approximate
      ? this.currentLocation
      : null;
    if (approximateFallback) {
      locationDebug("info", "locate:approximate-fallback-retained", approximateFallback);
    }
    locationDebug("info", "locate:precise-start");
    const request = (async () => {
      try {
        const coordinate = await this.getPreciseLocation();
        locationDebug("info", "locate:precise-success", { coordinate });
        return { coordinate, approximate: false };
      } catch (error) {
        locationDebug("warn", "locate:precise-fallback", {
          error: debugError(error),
        });
        if (approximateFallback) {
          locationDebug(
            "info",
            "locate:approximate-fallback-used",
            approximateFallback,
          );
          return approximateFallback;
        }
        const coordinate = await this.getIpLocation();
        if (coordinate) {
          locationDebug("info", "locate:ip-fallback-success", { coordinate });
          return { coordinate, approximate: true };
        }
        locationDebug("error", "locate:ip-fallback-empty");
        throw error;
      }
    })()
      .then((result) => {
        this.currentLocation = result;
        return result;
      })
      .finally(() => {
        this.currentLocationRequest = null;
      });
    this.currentLocationRequest = request;
    return request;
  }

  private async hasGrantedLocationPermission() {
    if (!navigator.permissions) {
      locationDebug("warn", "permission:api-unavailable");
      return false;
    }
    try {
      const permission = await navigator.permissions.query({ name: "geolocation" });
      locationDebug("info", "permission:state", { state: permission.state });
      return permission.state === "granted";
    } catch (error) {
      locationDebug("warn", "permission:query-failed", {
        error: debugError(error),
      });
      return false;
    }
  }

  private getPreciseLocation() {
    if (this.preciseLocation) {
      locationDebug("info", "geolocation:cache-hit", {
        coordinate: this.preciseLocation,
      });
      return Promise.resolve(this.preciseLocation);
    }
    if (this.preciseLocationRequest) {
      locationDebug("info", "geolocation:reuse-pending-request");
      return this.preciseLocationRequest;
    }
    if (!navigator.geolocation) {
      locationDebug("warn", "geolocation:api-unavailable");
      return Promise.reject(
        new TencentMapWebError("当前浏览器不支持定位", "SERVICE_FAILED"),
      );
    }
    locationDebug("info", "geolocation:request-start", {
      enableHighAccuracy: true,
      timeout: 8000,
      maximumAge: 0,
    });
    const request = new Promise<MapCoordinate>((resolve, reject) => {
      let settled = false;
      const timeout = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        locationDebug("warn", "geolocation:application-timeout");
        reject(new TencentMapWebError("获取当前位置超时", "SERVICE_FAILED"));
      }, 8000);
      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (settled) {
            locationDebug("warn", "geolocation:late-success-ignored", {
              timestamp: position.timestamp,
            });
            return;
          }
          settled = true;
          window.clearTimeout(timeout);
          const accuracy = position.coords.accuracy;
          const coordinate = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          };
          locationDebug("info", "geolocation:success-callback", {
            coordinate,
            accuracy,
            timestamp: position.timestamp,
          });
          if (!isValidMapCoordinate(coordinate)) {
            locationDebug("error", "geolocation:invalid-coordinate", { coordinate });
            reject(new TencentMapWebError("浏览器返回了无效位置", "INVALID_RESULT"));
            return;
          }
          if (
            !Number.isFinite(accuracy)
            || accuracy > MAX_PRECISE_LOCATION_ACCURACY_METERS
          ) {
            locationDebug("warn", "geolocation:accuracy-rejected", {
              coordinate,
              accuracy,
              maximumAccuracy: MAX_PRECISE_LOCATION_ACCURACY_METERS,
            });
            reject(new TencentMapWebError(
              "浏览器定位精度过低，继续使用 IP 定位",
              "INVALID_RESULT",
            ));
            return;
          }
          resolve(coordinate);
        },
        (error) => {
          if (settled) {
            locationDebug("warn", "geolocation:late-error-ignored", {
              code: error.code,
              message: error.message,
            });
            return;
          }
          settled = true;
          window.clearTimeout(timeout);
          locationDebug("warn", "geolocation:error-callback", {
            code: error.code,
            message: error.message,
          });
          reject(new TencentMapWebError(
            error.code === error.PERMISSION_DENIED
              ? "定位权限未授权"
              : error.code === error.TIMEOUT
                ? "获取当前位置超时"
                : "无法获取当前位置",
            "SERVICE_FAILED",
            error,
          ));
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
      );
    })
      .then(async (coordinate) => {
        locationDebug("info", "coordinate-translate:start", { coordinate });
        const params = new URLSearchParams({
          location: `${coordinate.latitude},${coordinate.longitude}`,
        });
        try {
          const response = await requestTencentMapProxy<TencentWebServiceResponse & {
            locations?: TencentWebServiceLocation[];
          }>(`/api/tencent-map/coordinate-translate?${params.toString()}`);
          const translated = response.locations?.[0]
            ? toWebServiceCoordinate(response.locations[0])
            : coordinate;
          const normalized = isValidMapCoordinate(translated) ? translated : coordinate;
          locationDebug("info", "coordinate-translate:success", {
            source: coordinate,
            translated,
            normalized,
          });
          this.preciseLocation = normalized;
          this.searchLocation = normalized;
          return normalized;
        } catch (error) {
          locationDebug("warn", "coordinate-translate:fallback-source", {
            coordinate,
            error: debugError(error),
          });
          this.preciseLocation = coordinate;
          this.searchLocation = coordinate;
          return coordinate;
        }
      })
      .finally(() => {
        this.preciseLocationRequest = null;
      });
    this.preciseLocationRequest = request;
    return request;
  }

  private async getIpLocation() {
    locationDebug("info", "ip-location:request-start");
    const response = await requestTencentMapProxy<TencentWebServiceResponse & {
      result?: { location?: TencentWebServiceLocation };
    }>("/api/tencent-map/ip-location");
    if (!response.result?.location) {
      locationDebug("warn", "ip-location:empty", { response });
      return null;
    }
    const coordinate = toWebServiceCoordinate(response.result.location);
    if (!isValidMapCoordinate(coordinate)) {
      locationDebug("error", "ip-location:invalid-coordinate", { coordinate });
      return null;
    }
    locationDebug("info", "ip-location:success", { coordinate });
    return coordinate;
  }

  private scheduleDrivingRequest<T>(operation: () => Promise<T>, signal?: AbortSignal) {
    const scheduled = this.drivingRequestQueue.then(async () => {
      if (signal?.aborted) throw new Error("路线计算已取消");
      const remaining = this.nextDrivingRequestAt - Date.now();
      if (remaining > 0) await wait(remaining);
      if (signal?.aborted) throw new Error("路线计算已取消");
      this.nextDrivingRequestAt = Date.now() + 650;
      return operation();
    });
    this.drivingRequestQueue = scheduled.then(() => undefined, () => undefined);
    return scheduled;
  }
}
