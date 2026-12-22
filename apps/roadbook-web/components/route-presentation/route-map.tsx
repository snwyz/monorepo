"use client";

import { ActionContent } from "@/components/ui/mobius-loader";
import type {
  DrivingRoute,
  DrivingRouteLeg,
  MapCoordinate,
  WebMapAdapter,
  WebMapCanvas,
  WebMapChargingStation,
  WebMapControlPoint,
  WebMapFeaturedRoad,
  WebMapFeaturedRouteControlPoint,
  WebMapFeaturedRouteMarker,
  WebMapFitOptions,
  WebMapProvider,
  WebMapRouteLeg,
  WebMapRouteLegInsertion,
} from "@roadbook/map/web";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";

import {
  ROUTE_PLAN_CONTROL_POINT_LIMIT,
  type ControlPoint,
} from "@/domain/route-planning/model";
import { getRouteLegIds } from "@/domain/route-planning/route-leg-travel-mode";
import { LocateIcon } from "@/components/route-presentation/tool-icons";
import { bindMapViewportGestureGuard } from "@/components/route-presentation/map-viewport-gesture-guard";

interface RouteMapProps {
  elevationHandle?: Ref<RouteElevationMapHandle>;
  providerControl: ReactNode;
  mobileOcclusion: number;
  adapter: WebMapAdapter | null;
  provider: WebMapProvider;
  controlPoints: ControlPoint[];
  route: DrivingRoute | null;
  partialLegs?: DrivingRouteLeg[];
  selectedControlPointId: string | null;
  selectedRouteLegId: string | null;
  routeUpdating: boolean;
  focusControlPointRequest: { id: string; sequence: number } | null;
  fitRoutePlanRequest: { planId: string; sequence: number } | null;
  featuredRouteId: string | null;
  featuredRoads: WebMapFeaturedRoad[];
  featuredControlPoints: WebMapFeaturedRouteControlPoint[];
  featuredMarkers: WebMapFeaturedRouteMarker[];
  featuredFocusRequest: { coordinate: MapCoordinate; zoom: number; sequence: number } | null;
  chargingStations: WebMapChargingStation[];
  chargingFocusRequest: { coordinate: MapCoordinate; sequence: number } | null;
  onSelectChargingStation: (id: string) => void;
  onDoubleClick: (coordinate: { latitude: number; longitude: number }) => void;
  onClearRouteLegSelection: () => void;
  onSelectControlPoint: (id: string) => void;
  onSelectRouteLeg: (id: string) => void;
  onSelectFeaturedControlPoint: (id: string) => void;
  onSelectFeaturedMarker: (id: string) => void;
  onInsertRouteLegControlPoint: (
    routeLegId: string,
    coordinate: MapCoordinate,
  ) => void;
}

export interface RouteElevationMapHandle {
  highlight(paths: MapCoordinate[][]): void;
  browse(coordinate: MapCoordinate | null): void;
  focus(paths: MapCoordinate[][]): void;
}

const MOBILE_DISTANCE_FALLBACK_METERS = 2_000;
const EARTH_RADIUS_METERS = 6_371_000;

function getMapFitOptions(mobileOcclusion = 0): WebMapFitOptions {
  const isMobile = window.matchMedia("(max-width: 760px)").matches;
  return {
    animated: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    padding: isMobile
      ? { top: 48, right: 96, bottom: Math.max(124, Math.min(mobileOcclusion, window.innerHeight * 0.56) + 20), left: 96 }
      : { top: 96, right: 24, bottom: 96, left: 356 },
  };
}

function getCoordinateDistanceMeters(from: MapCoordinate, to: MapCoordinate) {
  const latitudeDelta = (to.latitude - from.latitude) * Math.PI / 180;
  const longitudeDelta = (to.longitude - from.longitude) * Math.PI / 180;
  const fromLatitude = from.latitude * Math.PI / 180;
  const toLatitude = to.latitude * Math.PI / 180;
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(fromLatitude) * Math.cos(toLatitude)
    * Math.sin(longitudeDelta / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

function getMapControlPoints(points: ControlPoint[], selectedId: string | null): WebMapControlPoint[] {
  if (!points.length) return [];
  // 标签朝路线范围内侧展开，避免最东侧的地点名称伸入工作面板。
  const longitudes = points.map((point) => point.longitude);
  const center = (Math.min(...longitudes) + Math.max(...longitudes)) / 2;
  return points.map((point, index) => ({
    ...point,
    order: index + 1,
    role: index === 0 ? "start" : index === points.length - 1 ? "end" : "waypoint",
    labelSide: point.longitude > center ? "left" : "right",
    selected: point.id === selectedId,
  }));
}

function getMapRouteLegs(
  points: ControlPoint[], route: DrivingRoute | null, partialLegs: DrivingRouteLeg[] | undefined,
  updating: boolean, selectedId: string | null,
): WebMapRouteLeg[] {
  const project = (leg: DrivingRouteLeg, stale: boolean, isReturn = false) => ({
    id: leg.id, path: leg.path, roadSections: leg.roadSections,
    selected: leg.id === selectedId, stale, isReturn,
  });
  const visible = partialLegs?.map(leg => project(leg, false)) ?? [];
  if (!route) return visible;
  // 重算时只保留新点序中尚未替换的旧路段，避免旧连线跨过新插入的地点。
  const pending = partialLegs
    ? new Set(getRouteLegIds(points).slice(partialLegs.length, route.scope === "round-trip" ? undefined : -1))
    : null;
  route.legs.forEach((leg, index) => {
    if (!pending || pending.has(leg.id)) {
      visible.push(project(leg, updating, route.scope === "round-trip" && index === route.legs.length - 1));
    }
  });
  return visible;
}

function getRouteCoordinates(route: DrivingRoute) {
  return route.legs.flatMap((leg) => leg.path);
}

function getRouteLegInsertion(
  route: DrivingRoute | null,
  controlPoints: ControlPoint[],
  selectedRouteLegId: string | null,
): WebMapRouteLegInsertion | null {
  if (
    !route
    || !selectedRouteLegId
    || controlPoints.length >= ROUTE_PLAN_CONTROL_POINT_LIMIT
  ) return null;
  const leg = route.legs.find((item) => item.id === selectedRouteLegId);
  if (!leg) return null;
  const from = controlPoints.find((point) => point.id === leg.fromControlPointId);
  const to = controlPoints.find((point) => point.id === leg.toControlPointId);
  if (!from || !to) return null;
  return {
    routeLegId: leg.id,
    from,
    to,
    coordinate: {
      latitude: (from.latitude + to.latitude) / 2,
      longitude: (from.longitude + to.longitude) / 2,
    },
  };
}

export function RouteMap({
  elevationHandle,
  providerControl,
  mobileOcclusion,
  adapter,
  provider,
  controlPoints,
  route,
  partialLegs,
  selectedControlPointId,
  selectedRouteLegId,
  routeUpdating,
  focusControlPointRequest,
  fitRoutePlanRequest,
  featuredRouteId,
  featuredRoads,
  featuredControlPoints,
  featuredMarkers,
  featuredFocusRequest,
  chargingStations,
  chargingFocusRequest,
  onSelectChargingStation,
  onDoubleClick,
  onClearRouteLegSelection,
  onSelectControlPoint,
  onSelectRouteLeg,
  onSelectFeaturedControlPoint,
  onSelectFeaturedMarker,
  onInsertRouteLegControlPoint,
}: RouteMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mobileOcclusionRef = useRef(mobileOcclusion);
  const canvasRef = useRef<WebMapCanvas | null>(null);
  useImperativeHandle(elevationHandle, () => ({
    highlight: (paths) => canvasRef.current?.setElevationHighlight(paths),
    browse: (coordinate) => canvasRef.current?.setElevationPosition(coordinate),
    focus: (paths) => canvasRef.current?.fitCoordinates(paths.flat(), {
      ...getMapFitOptions(mobileOcclusionRef.current),
      padding: { top: 96, right: 72, bottom: 352, left: 356 },
    }),
  }), []);

  useEffect(() => {
    canvasRef.current?.setElevationHighlight([]);
    canvasRef.current?.setElevationPosition(null);
  }, [route, routeUpdating, provider, featuredRouteId]);
  const controlPointsRef = useRef(controlPoints);
  const routeRef = useRef(route);
  const mapLegs = useMemo(
    () => getMapRouteLegs(controlPoints, route, partialLegs, routeUpdating, selectedRouteLegId),
    [controlPoints, route, partialLegs, routeUpdating, selectedRouteLegId],
  );
  const mapLegsRef = useRef(mapLegs);
  const routeUpdatingRef = useRef(routeUpdating);
  const selectedControlPointIdRef = useRef(selectedControlPointId);
  const selectedRouteLegIdRef = useRef(selectedRouteLegId);
  const fitRoutePlanRequestRef = useRef(fitRoutePlanRequest);
  const featuredRouteIdRef = useRef(featuredRouteId);
  const featuredRoadsRef = useRef(featuredRoads);
  const featuredControlPointsRef = useRef(featuredControlPoints);
  const featuredMarkersRef = useRef(featuredMarkers);
  const chargingStationsRef = useRef(chargingStations);
  const eventHandlersRef = useRef({
    onSelectChargingStation,
    onDoubleClick,
    onClearRouteLegSelection,
    onSelectControlPoint,
    onSelectRouteLeg,
    onSelectFeaturedControlPoint,
    onSelectFeaturedMarker,
    onInsertRouteLegControlPoint,
  });
  const appliedFitRoutePlanSequenceRef = useRef<number | null>(null);
  const appliedFeaturedRouteIdRef = useRef<string | null>(null);
  const previousControlPointIdsRef = useRef<string[]>([]);
  const checkedRouteViewportRef = useRef<DrivingRoute | null>(null);
  const [locationMessage, setLocationMessage] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [mapVisualReady, setMapVisualReady] = useState(false);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    return bindMapViewportGestureGuard(container);
  }, []);

  useEffect(() => {
    eventHandlersRef.current = {
      onSelectChargingStation,
      onDoubleClick,
      onClearRouteLegSelection,
      onSelectControlPoint,
      onSelectRouteLeg,
      onSelectFeaturedControlPoint,
      onSelectFeaturedMarker,
      onInsertRouteLegControlPoint,
    };
  }, [
    onSelectChargingStation,
    onClearRouteLegSelection,
    onDoubleClick,
    onInsertRouteLegControlPoint,
    onSelectControlPoint,
    onSelectFeaturedControlPoint,
    onSelectFeaturedMarker,
    onSelectRouteLeg,
  ]);

  useEffect(() => {
    controlPointsRef.current = controlPoints;
  }, [controlPoints]);

  useEffect(() => {
    chargingStationsRef.current = chargingStations;
    canvasRef.current?.setChargingStations(chargingStations);
  }, [chargingStations]);

  useEffect(() => {
    if (!chargingFocusRequest) return;
    canvasRef.current?.focusCoordinate(chargingFocusRequest.coordinate, getMapFitOptions(mobileOcclusionRef.current).padding!);
  }, [chargingFocusRequest]);

  useEffect(() => {
    routeRef.current = route;
    mapLegsRef.current = mapLegs;
    routeUpdatingRef.current = routeUpdating;
    selectedControlPointIdRef.current = selectedControlPointId;
    selectedRouteLegIdRef.current = selectedRouteLegId;
  }, [route, mapLegs, routeUpdating, selectedControlPointId, selectedRouteLegId]);

  useEffect(() => {
    featuredRouteIdRef.current = featuredRouteId;
    featuredRoadsRef.current = featuredRoads;
    featuredControlPointsRef.current = featuredControlPoints;
    featuredMarkersRef.current = featuredMarkers;
  }, [featuredControlPoints, featuredMarkers, featuredRoads, featuredRouteId]);

  useEffect(() => {
    mobileOcclusionRef.current = mobileOcclusion;
    const canvas = canvasRef.current;
    // 全展开用于编辑，不把地图挤入顶部的狭小条带。
    if (!canvas || !mobileOcclusion || mobileOcclusion > window.innerHeight * 0.72) return;
    const coordinates = routeRef.current ? getRouteCoordinates(routeRef.current) : controlPointsRef.current;
    const options = getMapFitOptions(mobileOcclusion);
    const selectedStation = chargingStationsRef.current.find((station) => station.selected);
    if (selectedStation) {
      canvas.focusCoordinate(selectedStation, options.padding!);
      return;
    }
    if (coordinates.length && !canvas.containsCoordinates(coordinates, options.padding!)) {
      canvas.fitCoordinates(coordinates, options);
    }
  }, [mobileOcclusion]);

  const fitPendingRoutePlan = useCallback((canvas: WebMapCanvas | null) => {
    const request = fitRoutePlanRequestRef.current;
    if (
      !canvas
      || !request
      || appliedFitRoutePlanSequenceRef.current === request.sequence
      || controlPointsRef.current.length === 0
    ) return;
    canvas.fitCoordinates(controlPointsRef.current, getMapFitOptions(mobileOcclusionRef.current));
    appliedFitRoutePlanSequenceRef.current = request.sequence;
  }, []);

  const fitRouteGeometryIfNeeded = useCallback((
    canvas: WebMapCanvas | null,
    nextRoute: DrivingRoute | null,
  ) => {
    if (!canvas || !nextRoute) return;
    const coordinates = getRouteCoordinates(nextRoute);
    if (coordinates.length === 0) return;
    const options = getMapFitOptions(mobileOcclusionRef.current);
    if (!canvas.containsCoordinates(coordinates, options.padding!)) {
      canvas.fitCoordinates(coordinates, options);
    }
  }, []);

  const fitFeaturedRouteIfNeeded = useCallback((canvas: WebMapCanvas | null) => {
    const routeId = featuredRouteIdRef.current;
    if (!canvas || !routeId || appliedFeaturedRouteIdRef.current === routeId) return;
    const coordinates = featuredRoadsRef.current.flatMap((road) => road.path);
    if (coordinates.length === 0) return;
    canvas.fitCoordinates(coordinates, getMapFitOptions(mobileOcclusionRef.current));
    appliedFeaturedRouteIdRef.current = routeId;
  }, []);

  useEffect(() => {
    fitRoutePlanRequestRef.current = fitRoutePlanRequest;
    fitPendingRoutePlan(canvasRef.current);
  }, [fitRoutePlanRequest, fitPendingRoutePlan]);

  useEffect(() => {
    if (!adapter || !containerRef.current) return;
    let disposed = false;
    let firstReady = false;
    const container = containerRef.current;
    const canvas = adapter.createMap(container, {
      zoom: 11,
      onDoubleClick: (value) => {
        // 手机端地图点击选点暂缓开放，待交互方案确认；保留桌面端双击选点。
        if (window.matchMedia("(max-width: 760px)").matches) return;
        eventHandlersRef.current.onDoubleClick(value);
      },
      onMapBackgroundSelect: () => (
        eventHandlersRef.current.onClearRouteLegSelection()
      ),
      onMarkerSelect: (id) => eventHandlersRef.current.onSelectControlPoint(id),
      onChargingStationSelect: (id) => eventHandlersRef.current.onSelectChargingStation(id),
      onRouteLegSelect: (id) => eventHandlersRef.current.onSelectRouteLeg(id),
      onRouteLegInsert: (routeLegId, value) => (
        eventHandlersRef.current.onInsertRouteLegControlPoint(routeLegId, value)
      ),
      onFeaturedRouteControlPointSelect: (id) => (
        eventHandlersRef.current.onSelectFeaturedControlPoint(id)
      ),
      onFeaturedRouteMarkerSelect: (id) => (
        eventHandlersRef.current.onSelectFeaturedMarker(id)
      ),
      onLoading: () => setMapVisualReady(false),
      onReady: () => {
        if (disposed) return;
        setMapVisualReady(true);
        if (!firstReady && ["localhost", "127.0.0.1"].includes(window.location.hostname)) {
          console.debug("[Roadbook performance]", JSON.stringify({ name: "MapReady", value: Math.round(performance.now()) }));
        }
        firstReady = true;
      },
    });
    canvasRef.current = canvas;
    appliedFitRoutePlanSequenceRef.current = null;
    appliedFeaturedRouteIdRef.current = null;
    canvas.setControlPoints(
      getMapControlPoints(controlPointsRef.current, selectedControlPointIdRef.current),
    );
    canvas.setFeaturedRoads(featuredRoadsRef.current);
    canvas.setFeaturedRouteControlPoints(featuredControlPointsRef.current);
    canvas.setFeaturedRouteMarkers(featuredMarkersRef.current);
    canvas.setChargingStations(chargingStationsRef.current);
    fitPendingRoutePlan(canvas);
    fitFeaturedRouteIfNeeded(canvas);
    canvas.setRouteLegs(mapLegsRef.current);
    canvas.setRouteLegInsertion(getRouteLegInsertion(
      routeUpdatingRef.current ? null : routeRef.current,
      controlPointsRef.current,
      selectedRouteLegIdRef.current,
    ));
    fitRouteGeometryIfNeeded(canvas, routeRef.current);
    checkedRouteViewportRef.current = routeRef.current;
    // 授权定位可以晚到，用户已操作地图时不再移动镜头。
    let interacted = false;
    const keepViewport = () => { interacted = true; };
    const gestures = ["pointerdown", "wheel", "keydown"];
    for (const event of gestures) container.addEventListener(event, keepViewport, { capture: true, passive: true });
    void adapter.resolveAuthorizedLocation().then((preciseCoordinate) => {
      if (
        preciseCoordinate &&
        !disposed &&
        canvasRef.current === canvas &&
        controlPointsRef.current.length === 0 &&
        !featuredRouteIdRef.current
      ) {
        canvas.setUserLocation({
          coordinate: preciseCoordinate,
          approximate: false,
        });
        if (!interacted) canvas.setView(preciseCoordinate, 14);
      }
    });
    return () => {
      disposed = true;
      canvasRef.current = null;
      for (const event of gestures) container.removeEventListener(event, keepViewport, true);
      canvas.destroy();
    };
  }, [
    adapter,
    fitPendingRoutePlan,
    fitRouteGeometryIfNeeded,
    fitFeaturedRouteIfNeeded,
  ]);

  useEffect(() => {
    canvasRef.current?.setFeaturedRoads(featuredRoads);
    if (!featuredRouteId) {
      appliedFeaturedRouteIdRef.current = null;
      return;
    }
    fitFeaturedRouteIfNeeded(canvasRef.current);
  }, [featuredRoads, featuredRouteId, fitFeaturedRouteIfNeeded]);

  useEffect(() => {
    canvasRef.current?.setFeaturedRouteControlPoints(featuredControlPoints);
  }, [featuredControlPoints]);

  useEffect(() => {
    canvasRef.current?.setFeaturedRouteMarkers(featuredMarkers);
  }, [featuredMarkers]);

  useEffect(() => {
    if (!featuredFocusRequest) return;
    canvasRef.current?.setView(
      featuredFocusRequest.coordinate,
      featuredFocusRequest.zoom,
    );
  }, [featuredFocusRequest]);

  useEffect(() => {
    canvasRef.current?.setControlPoints(
      getMapControlPoints(controlPoints, selectedControlPointId),
    );
  }, [controlPoints, selectedControlPointId]);

  useEffect(() => {
    if (!focusControlPointRequest) return;
    const point = controlPointsRef.current.find(
      (controlPoint) => controlPoint.id === focusControlPointRequest.id,
    );
    if (!point) return;
    canvasRef.current?.focusCoordinate(point, getMapFitOptions(mobileOcclusionRef.current).padding!);
  }, [focusControlPointRequest]);

  useEffect(() => {
    const previousIds = previousControlPointIdsRef.current;
    const currentIds = controlPoints.map((point) => point.id);
    previousControlPointIdsRef.current = currentIds;
    if (controlPoints.length < 2 || currentIds.length <= previousIds.length) return;
    if (
      fitRoutePlanRequest
      && appliedFitRoutePlanSequenceRef.current === fitRoutePlanRequest.sequence
    ) return;

    const addedPoint = controlPoints.find((point) => !previousIds.includes(point.id));
    if (!addedPoint) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const options = getMapFitOptions(mobileOcclusionRef.current);
    const exceedsMobileDistanceFallback = window.matchMedia("(max-width: 760px)").matches
      && controlPoints.some((point) => (
        point.id !== addedPoint.id
        && getCoordinateDistanceMeters(point, addedPoint) > MOBILE_DISTANCE_FALLBACK_METERS
      ));
    if (
      exceedsMobileDistanceFallback
      || !canvas.containsCoordinates(controlPoints, options.padding!)
    ) {
      canvas.fitCoordinates(controlPoints, options);
    }
  }, [controlPoints, fitRoutePlanRequest]);

  useEffect(() => {
    canvasRef.current?.setRouteLegs(mapLegs);
    if (!route) {
      checkedRouteViewportRef.current = null;
      return;
    }
    if (routeUpdating || checkedRouteViewportRef.current === route) return;
    checkedRouteViewportRef.current = route;
    // 路段选择只改变高亮；方式重算后也保留正在观察的视野。
    if (selectedRouteLegId) return;
    fitRouteGeometryIfNeeded(canvasRef.current, route);
  }, [fitRouteGeometryIfNeeded, route, mapLegs, routeUpdating, selectedRouteLegId]);

  useEffect(() => {
    canvasRef.current?.setRouteLegInsertion(getRouteLegInsertion(
      routeUpdating ? null : route,
      controlPoints,
      selectedRouteLegId,
    ));
  }, [controlPoints, route, routeUpdating, selectedRouteLegId]);

  const locate = async () => {
    try {
      const canvas = canvasRef.current;
      if (!canvas) return;
      setLocationMessage(null);
      setLocating(true);
      const result = await canvas.locate();
      setLocationMessage(
        result.approximate
          ? "精确定位失败，已定位到当前城市"
          : "已定位到当前位置",
      );
    } catch (error) {
      setLocationMessage(error instanceof Error ? error.message : "定位失败");
    } finally {
      setLocating(false);
    }
    window.setTimeout(() => setLocationMessage(null), 2400);
  };

  return (
    <div
      className="route-map"
      aria-label={`${provider === "amap" ? "高德" : "腾讯"}地图路线工作区`}
    >
      <div ref={containerRef} className="route-map__canvas" aria-busy={!mapVisualReady} />
      {mapVisualReady ? (
        <div className="map-center-location" aria-hidden="true">
          <span className="loc_icon center_icon" />
        </div>
      ) : null}
      <div className="map-attribution">{provider === "amap" ? "高德地图" : "腾讯地图"}</div>
      <div data-glass="surface" className="map-controls" aria-label="地图工具">
        {providerControl && <>
          {providerControl}
          <span className="map-controls__divider" />
        </>}
        <button
          type="button"
          onClick={locate}
          disabled={locating}
          aria-busy={locating}
          aria-label={locating ? "正在定位" : "定位到当前位置"}
          title="定位"
        >
          <ActionContent pending={locating}><LocateIcon /></ActionContent>
        </button>
      </div>
      {locationMessage ? (
        <div data-glass="surface" className="map-toast" role="status">
          {locationMessage}
        </div>
      ) : null}
    </div>
  );
}
