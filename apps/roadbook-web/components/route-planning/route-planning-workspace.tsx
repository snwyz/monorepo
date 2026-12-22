"use client";

import { SharedRouteLoading } from "@/components/cloud-routes/shared-route-loading";
import CloudWorkspace from "@/components/cloud-routes/cloud-workspace";
import { useSharedRoute } from "@/components/cloud-routes/route-editor";
import { routeWorkspaceEntry } from "@/infrastructure/route-plan/route-share-link";
import { useWorkspaceNavigation } from "@/hooks/use-workspace-navigation";
import { acceptsPlace, type SearchIntent } from "@/domain/map-search/search-intent";
import { AccountAccessProvider, AccountEntry, useAccountAccess } from "@/components/identity-access/account-entry";

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { RoutePointGuidance } from "./route-point-guidance";
import { ArrowUpRight, RotateCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MobiusLoader } from "@/components/ui/mobius-loader";
import type { PlaceCandidate, MapCoordinate } from "@roadbook/map/web";

import { WorkspaceTaskSheet, WorkspaceSheetPage } from "@/components/route-presentation/workspace-task-sheet";
import { ElevationPanel } from "@/components/elevation-analysis/elevation-panel";
import { FeaturedRouteModeBadge } from "@/components/featured-driving-route/featured-route-mode-badge";
import { MapProviderSwitch } from "@/components/map-provider/map-provider-switch";
import { GlobalSearch, type GlobalSearchHandle } from "@/components/map-search/global-search";
import { RoutePlanCreateButton, RoutePlanSelector } from "@/components/route-plan-catalog/route-plan-selector";
import { getRouteLegTravelMode } from "@/domain/route-planning/route-leg-travel-mode";
import { RouteMetricsPanel } from "@/components/route-metrics/route-metrics-panel";
import { RouteChargingEntry } from "@/components/route-charging/route-charging-entry";
import { RouteMap, type RouteElevationMapHandle } from "@/components/route-presentation/route-map";
import { RouteCalculationFeedback } from "@/components/route-planning/route-calculation-feedback";
import { AlertIcon, ChevronDownIcon, LayersIcon } from "@/components/ui/icons";
import { appToast } from "@/components/ui/toast-store";
import type { FeaturedDrivingRoute } from "@/domain/featured-driving-route/model";
import { hasRouteLeg, formatPlanDisplayName, ROUTE_PLAN_CONTROL_POINT_LIMIT } from "@/domain/route-planning/model";
import { useFeaturedDrivingRouteAtlas } from "@/hooks/use-featured-driving-route-atlas";
import { useRoutePublication } from "@/components/cloud-routes/use-route-publication";
import { useUnifiedRoutes } from "@/hooks/use-unified-routes";
import { useRoutePlanningWorkspace } from "@/hooks/use-route-planning-workspace";
import { useRouteCharging } from "@/hooks/use-route-charging";
import type { RouteChargingCandidate } from "@/domain/route-charging/model";
import { StaticFeaturedDrivingRouteRepository } from "@/infrastructure/featured-driving-route/static-featured-driving-route-repository";
import { createMapNavigationUri } from "@/lib/map-navigation/map-navigation-uri";
import type { WeatherForecastTarget } from "@/domain/weather-forecast/model";

const RouteAddressList = lazy(() => import("@/components/route-planning/route-address-list").then((module) => ({ default: module.RouteAddressList })));

const RouteLegDetail = lazy(() => import("@/components/route-planning/route-leg-detail").then((module) => ({ default: module.RouteLegDetail })));
const RouteStrategySelector = lazy(() => import("@/components/route-planning/route-strategy-selector").then((module) => ({ default: module.RouteStrategySelector })));

const FeaturedRoutePanel = lazy(() => import("@/components/featured-driving-route/featured-route-panel").then((module) => ({ default: module.FeaturedRoutePanel })));

const ControlPointDeleteConfirmation = lazy(() =>
  import("@/components/route-planning/control-point-delete-confirmation").then(
    (module) => ({ default: module.ControlPointDeleteConfirmation }),
  ),
);

const WeatherForecastCard = lazy(() =>
  import("@/components/weather-forecast/weather-forecast-card").then(
    (module) => ({ default: module.WeatherForecastCard }),
  ),
);

const featuredRouteRepository = new StaticFeaturedDrivingRouteRepository();
const RouteChargingPanel = lazy(() => import("@/components/route-charging/route-charging-panel").then((module) => ({ default: module.RouteChargingPanel })));


function subscribeToLocation(change: () => void) {
  window.addEventListener("popstate", change);
  return () => window.removeEventListener("popstate", change);
}

export function RoutePlanningWorkspace({ initialShare = false }: { initialShare?: boolean }) {
  const href = useSyncExternalStore(subscribeToLocation, () => window.location.href, () => "");
  const entry = href ? routeWorkspaceEntry(new URL(href)) : { token: null, initialPlanId: null };
  return <AccountAccessProvider><PlanningWorkspaceContent {...entry} openingShare={initialShare && !href} /></AccountAccessProvider>;
}

function PlanningWorkspaceContent({ initialPlanId, token, openingShare }: { initialPlanId: string | null; token: string | null; openingShare: boolean }) {
  const { account, loginPanel, loginInSheet, cancel, checking, error, refresh } = useAccountAccess();
  const sharing = openingShare || token !== null;
  const workspace = useRoutePlanningWorkspace();
  const shared = useSharedRoute(token, workspace);
  const routes = useUnifiedRoutes(workspace, sharing ? undefined : account?.id);
  const { library, catalog } = routes;
  const countReady = workspace.catalogReady && !workspace.catalogError && !checking && !error && !routes.status?.loading && !routes.status?.listError;
  const waitingForCatalog = !catalog.length && (checking || routes.status?.loading);
  useEffect(() => {
    if (workspace.draftStatus === "failed") {
      appToast.fail("本机暂存失败，最新编辑仍保留。请返回当前规划重试暂存后，再切换路线。");
    }
  }, [workspace.draftStatus]);
  const elevationMapRef = useRef<RouteElevationMapHandle>(null);
  const highlightElevation = useCallback((paths: MapCoordinate[][]) => elevationMapRef.current?.highlight(paths), []);
  const browseElevation = useCallback((coordinate: MapCoordinate | null) => elevationMapRef.current?.browse(coordinate), []);
  const focusElevation = useCallback((paths: MapCoordinate[][]) => elevationMapRef.current?.focus(paths), []);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchPreviewOpen, setSearchPreviewOpen] = useState(false);
  const [mapOcclusion, setMapOcclusion] = useState(0);
  const [business, setBusiness] = useState<"catalog" | "planning" | "guide">("catalog");
  const revealRoute = useCallback(() => setBusiness("planning"), []);
  const searchRef = useRef<GlobalSearchHandle>(null);
  const [intent, setIntent] = useState<SearchIntent>();
  const [results, setResults] = useState<PlaceCandidate[]>([]);
  const [candidate, setCandidate] = useState<PlaceCandidate | null>(null);
  const cancelInsertion = useCallback(() => { setIntent(undefined); setCandidate(null); }, []);
  const [searchEpoch, setSearchEpoch] = useState(0);
  const [mapEpoch, setMapEpoch] = useState(0);
  const [showedShare, setShowedShare] = useState(false);
  if (showedShare !== Boolean(shared.plan)) {
    setShowedShare(Boolean(shared.plan));
    // 切换普通任务复用地图，失权、退出预览时同时销毁受保护的镜头和图层。
    if (showedShare && !initialPlanId) setMapEpoch(n => n + 1);
  }
  const [previousOwner, setPreviousOwner] = useState(account?.id);
  if (previousOwner !== account?.id) {
    setPreviousOwner(account?.id);
    if (previousOwner) {
      setSearchEpoch(n => n + 1);
      setMapEpoch(n => n + 1);
      setSearchOpen(false); setResults([]); setIntent(undefined); setCandidate(null); setBusiness("catalog");
    }
  }
  if (business === "planning" && !workspace.activePlan) setBusiness("catalog");
  const featuredAtlas = useFeaturedDrivingRouteAtlas(workspace.adapter);
  const {
    activeRoute: activeFeaturedRoute,
    markers: featuredRouteMarkers,
    selectedControlPointId: featuredSelectedControlPointId,
    selectedMarkerId: featuredSelectedMarkerId,
    focusRequest: featuredFocusRequest,
    markerLimitReached,
    openRoute: openFeaturedRoute,
    closeRoute: closeFeaturedRoute,
    selectControlPoint: selectFeaturedControlPoint,
    selectMarker: selectFeaturedMarker,
    clearSelection: clearFeaturedSelection,
    addPlaceMarker,
    addCoordinateMarker,
    removeMarker: removeFeaturedMarker,
    clearMarkers: clearFeaturedMarkers,
  } = featuredAtlas;
  const featuredRoutes = useMemo(() => featuredRouteRepository.list(), []);
  const featuredCategories = useMemo(
    () => featuredRouteRepository.categories(),
    [],
  );
  const points = useMemo(
    () => workspace.activePlan?.controlPoints ?? [],
    [workspace.activePlan?.controlPoints],
  );
  const [weatherTargetId, setWeatherTargetId] = useState<string | null>(null);
  const weatherTarget = useMemo<WeatherForecastTarget | null>(() => {
    const point = points.find((item) => item.id === weatherTargetId);
    return point
      ? {
        id: point.id,
        name: point.name,
        latitude: point.latitude,
        longitude: point.longitude,
      }
      : null;
  }, [points, weatherTargetId]);
  const isFeaturedMode = Boolean(activeFeaturedRoute);
  const planning = points.length >= 2 && (workspace.routeStatus === "updating" || workspace.returnRouteLoading);
  const active = workspace.activePlan;
  const temporary = Boolean(active && points.length < 2);
  const defaultIntent = (): SearchIntent => activeFeaturedRoute ? { kind: "featured", routeId: activeFeaturedRoute.id }
    : business === "planning" && active ? { kind: "append", planId: active.id, lastId: points.at(-1)?.id, useOrigin: Boolean(workspace.candidateOrigin),
      label: !points.length ? workspace.candidateOrigin ? "从当前位置出发，选择终点" : "选择起点" : points.length === 1 ? "选择终点" : "追加途经点" }
    : { kind: "browse" };
  const searchIntent = intent ?? defaultIntent();
  function changeSearch(open: boolean) {
    if (open && !searchOpen) setIntent(previous => previous ?? defaultIntent());
    setSearchOpen(open);
  }
  const openEndpoint = (index: number) => {
    if (!active) return;
    const point = points[index];
    if (point) setIntent({ kind: "replace", planId: active.id, pointId: point.id, label: index === 0 ? "替换起点" : "替换终点" });
    else if (index === 0) setIntent({ kind: "append", planId: active.id, label: "选择起点" });
    searchRef.current?.open();
  };
  const isWeatherForecastOpen = !isFeaturedMode && Boolean(weatherTarget);
  const controlPointLimitReached =
    points.length >= ROUTE_PLAN_CONTROL_POINT_LIMIT;
  const controlPointLimitMessage = `当前点位已满（${points.length}/${ROUTE_PLAN_CONTROL_POINT_LIMIT}），请先删除一个点位`;
  const searchDisabledReason = isFeaturedMode && markerLimitReached
    ? `我的标记已满（${featuredRouteMarkers.length}/20），请先删除一个标记`
    : !isFeaturedMode && controlPointLimitReached && searchIntent.kind !== "replace" && searchIntent.kind !== "browse"
      ? controlPointLimitMessage
    : workspace.mapStatus !== "ready"
      ? "地图服务连接后可搜索"
      : undefined;
  const searchPlaceholder =
    isFeaturedMode
      ? "搜索地点，添加到我的标记"
      : workspace.startPointStatus === "manual-required" && points.length === 0
        ? (workspace.startPointMessage ?? "请搜索地点添加起点")
        : points.length === 0
          ? "搜索地点，规划当前位置出发路线"
          : "搜索地点，继续添加控制点";
  const {
    addCoordinate: addCoordinateToPlan,
    clearRouteLegSelection,
    removeControlPoint: removeControlPointFromPlan,
    selectControlPoint,
  } = workspace;
  const [deleteCandidateId, setDeleteCandidateId] = useState<string | null>(
    null,
  );
  const [deleteConfirmationLoaded, setDeleteConfirmationLoaded] =
    useState(false);
  const limitToastPlanIdRef = useRef<string | null>(null);
  const deleteCandidate = points.find(
    (point) => point.id === deleteCandidateId,
  );
  const entireRoute = Boolean(deleteCandidate && !temporary && !hasRouteLeg(points.filter(p => p.id !== deleteCandidateId)));
  const featuredRoads = useMemo(
    () => activeFeaturedRoute?.roads.map((road) => ({ ...road })) ?? [],
    [activeFeaturedRoute],
  );
  const featuredControlPoints = useMemo(
    () => activeFeaturedRoute?.controlPoints.map((point) => ({
      ...point,
      style: point.roadCode === "G219"
        ? "g219" as const
        : point.roadCode === "G331"
          ? "g331" as const
          : "g228" as const,
      selected: featuredSelectedControlPointId === point.id,
    })) ?? [],
    [activeFeaturedRoute, featuredSelectedControlPointId],
  );
  const featuredMarkers = useMemo(
    () => featuredRouteMarkers.map((marker) => ({
      ...marker,
      selected: featuredSelectedMarkerId === marker.id,
    })),
    [featuredRouteMarkers, featuredSelectedMarkerId],
  );

  useEffect(() => {
    const activePlanId = workspace.activePlan?.id ?? null;
    if (!controlPointLimitReached || !activePlanId) {
      limitToastPlanIdRef.current = null;
      return;
    }
    if (limitToastPlanIdRef.current === activePlanId) return;
    limitToastPlanIdRef.current = activePlanId;
    appToast.info(controlPointLimitMessage);
  }, [
    controlPointLimitMessage,
    controlPointLimitReached,
    workspace.activePlan?.id,
  ]);

  const addCoordinate = useCallback(
    (coordinate: { latitude: number; longitude: number }) => {
      setWeatherTargetId(null);
      if (activeFeaturedRoute) {
        if (markerLimitReached) {
          appToast.info("我的标记已满，请先删除一个标记");
          return;
        }
        setBusiness("guide");
        void addCoordinateMarker(coordinate);
        appToast.info("已添加到我的标记，不会改变黄金大环线");
        return;
      }
      if (business === "catalog" && !workspace.createPlan(false)) return;
      void addCoordinateToPlan(coordinate);
      revealRoute();
    },
    [
      business, workspace, addCoordinateToPlan,
      revealRoute,
      activeFeaturedRoute,
      addCoordinateMarker,
      markerLimitReached,
    ],
  );

  const selectSearchPlace = useCallback(
    (candidate: PlaceCandidate) => {
      if (!acceptsPlace(searchIntent, workspace.activePlan, activeFeaturedRoute?.id)) {
        appToast.info("目标已改变，请重新选择"); return;
      }
      setWeatherTargetId(null);
      if (activeFeaturedRoute) {
        setBusiness("guide");
        const markerId = addPlaceMarker(candidate);
        if (markerId) {
          appToast.info("已添加到我的标记，不会改变黄金大环线");
        }
        return;
      }
      if (searchIntent.kind === "replace") {
        if (!workspace.replacePlace(searchIntent.planId, searchIntent.pointId, candidate)) appToast.info("请选择不同的地点");
        return;
      }
      if (searchIntent.kind === "browse" && !workspace.createPlan(false)) return;
      if (searchIntent.kind === "insert") {
        if (!workspace.insertPlaceCandidate(searchIntent, candidate)) {
          appToast.info("路线已变化或点位已满，请重新选择插入位置");
        }
        cancelInsertion();
        revealRoute();
        return;
      }
      if (!workspace.addPlaceCandidate(candidate, searchIntent.kind === "append" && Boolean(searchIntent.useOrigin))) {
        appToast.info("请选择与起点不同的地点"); return;
      }
      revealRoute();
    },
    [activeFeaturedRoute, addPlaceMarker, searchIntent, cancelInsertion, revealRoute, workspace],
  );

  const loadFeaturedRoute = useCallback(async (route: FeaturedDrivingRoute, signal: AbortSignal) => {
    const loadedRoute = await featuredRouteRepository.loadById(route.id, signal);
    if (signal.aborted) return;
    if (!loadedRoute) throw new Error("热门路线不存在或已下线");
    setWeatherTargetId(null);
    openFeaturedRoute(loadedRoute);
    setBusiness("guide");
  }, [openFeaturedRoute]);

  const createPlan = useCallback(() => {
    routes.cancelOpen();
    const plan = workspace.createPlan();
    if (!plan) return null;
    setWeatherTargetId(null);
    closeFeaturedRoute();
    revealRoute();
    return plan;
  }, [closeFeaturedRoute, revealRoute, routes, workspace]);

  const loadPlan = useCallback(async (id: string) => {
    const loaded = await routes.load(id);
    if (!loaded) return false;
    setWeatherTargetId(null);
    closeFeaturedRoute();
    revealRoute();
    return loaded;
  }, [closeFeaturedRoute, revealRoute, routes]);

  const openInitial = useEffectEvent((id: string) => {
    if (!workspace.activePlan && library?.isAccountRoute(id)) void loadPlan(id);
    else if (!workspace.activePlan) appToast.fail("这条路线已不可用，请从我的路线重新选择");
  });
  useLayoutEffect(() => {
    if (!initialPlanId || !library) return;
    // 分享副本回到主地图后，等待账号目录确认归属再激活。
    const unsubscribe = library.state.subscribe(state => {
      if (state.loading || state.listError) return;
      unsubscribe();
      window.history.replaceState(null, "", "/");
      openInitial(initialPlanId);
    });
    return unsubscribe;
  }, [initialPlanId, library]);

  const selectMapControlPoint = useCallback(
    (id: string) => {
      selectControlPoint(id);
      if (points.some((point) => point.id === id)) {
        setWeatherTargetId(id);
        revealRoute();
      }
    },
    [points, revealRoute, selectControlPoint],
  );

  const closeWeatherForecast = useCallback(() => {
    setWeatherTargetId(null);
  }, []);

  const clearMapContextSelection = useCallback(() => {
    setWeatherTargetId(null);
    if (activeFeaturedRoute) {
      clearFeaturedSelection();
      return;
    }
    clearRouteLegSelection();
  }, [activeFeaturedRoute, clearFeaturedSelection, clearRouteLegSelection]);

  const requestControlPointRemoval = useCallback((id: string) => {
    setDeleteConfirmationLoaded(true);
    setDeleteCandidateId(id);
  }, []);

  const confirmControlPointRemoval = useCallback(() => {
    if (!deleteCandidateId) return;
    if (entireRoute && active) void routes.remove(active.id);
    else removeControlPointFromPlan(deleteCandidateId);
    setWeatherTargetId((current) => current === deleteCandidateId ? null : current);
    setDeleteCandidateId(null);
  }, [deleteCandidateId, removeControlPointFromPlan, entireRoute, active, routes]);

  useEffect(() => {
    const removableControlPointId =
      workspace.pendingControlPointId ?? workspace.selectedControlPointId;
    if (sharing || loginPanel || searchOpen || business !== "planning" || !removableControlPointId || deleteCandidateId) return;
    const requestRemovalWithKeyboard = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditing =
        target?.isContentEditable ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;
      const deleteSelectedPoint = ["Delete", "Backspace"].includes(event.key);
      const cancelPendingPoint =
        event.key === "Escape" && workspace.pendingControlPointId;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]') || isEditing || (!deleteSelectedPoint && !cancelPendingPoint)) return;
      event.preventDefault();
      requestControlPointRemoval(removableControlPointId);
    };
    window.addEventListener("keydown", requestRemovalWithKeyboard);
    return () =>
      window.removeEventListener("keydown", requestRemovalWithKeyboard);
  }, [
    deleteCandidateId, sharing, loginPanel, searchOpen, business,
    requestControlPointRemoval,
    workspace.pendingControlPointId,
    workspace.selectedControlPointId,
  ]);

  useEffect(() => {
    if (searchOpen || loginPanel || sharing || !workspace.selectedRouteLegId) return;
    const clearRouteSelectionWithKeyboard = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditing =
        target?.isContentEditable ||
        (target instanceof HTMLInputElement && target.type !== "radio") ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;
      const isDialogOpen = Boolean(
        target?.closest('[role="alertdialog"], [role="dialog"]'),
      );
      if (isEditing || isDialogOpen || event.key !== "Escape") return;
      event.preventDefault();
      clearRouteLegSelection();
    };
    window.addEventListener("keydown", clearRouteSelectionWithKeyboard);
    return () =>
      window.removeEventListener("keydown", clearRouteSelectionWithKeyboard);
  }, [clearRouteLegSelection, workspace.selectedRouteLegId, searchOpen, loginPanel, sharing]);

  const selectedLeg = workspace.route?.legs.find((leg) => leg.id === workspace.selectedRouteLegId);
  const [chargingEnabled, setChargingEnabled] = useState(false);
  const charging = useRouteCharging(workspace.route,
    `${workspace.activePlan?.id}:${workspace.mapProvider}:${workspace.route?.scope ?? "one-way"}`, workspace.routeContext?.sourceRevision ?? 0,
    chargingEnabled && !isFeaturedMode && points.length >= 2, workspace.routeStatus === "ready");
  const [chargingFocusRequest, setChargingFocusRequest] = useState<{ coordinate: MapCoordinate; sequence: number } | null>(null);
  const chargingMarkers = useMemo(() => charging.result?.stations.map((station) => ({
    id: station.id, name: station.name, ...station.coordinate, selected: station.id === charging.selectedStation?.id,
  })) ?? [], [charging.result, charging.selectedStation]);
  const selectedChargingStation = !weatherTarget && !selectedLeg ? charging.selectedStation : null;
  const selectChargingStation = (id: string | null) => {
    charging.selectStation(id);
    const station = charging.result?.stations.find((item) => item.id === id);
    if (station) {
      setWeatherTargetId(null);
      workspace.clearRouteLegSelection();
      setChargingFocusRequest((previous) => ({ coordinate: station.coordinate, sequence: (previous?.sequence ?? 0) + 1 }));
    }
    revealRoute();
  };
  const chargingAlreadyAdded = Boolean(selectedChargingStation && points.some((point) =>
    Math.abs(point.latitude - selectedChargingStation.coordinate.latitude) < 0.00001
    && Math.abs(point.longitude - selectedChargingStation.coordinate.longitude) < 0.00001));
  const chargingAddDisabledReason = chargingAlreadyAdded ? "该站点已在路线中"
    : controlPointLimitReached ? controlPointLimitMessage
    : !charging.current || workspace.routeStatus !== "ready" ? "等待沿途站点更新后再添加" : undefined;
  const addChargingStation = (station: RouteChargingCandidate) => {
    if (!workspace.activePlan || !workspace.routeContext || chargingAddDisabledReason) return;
    const inserted = workspace.insertPlaceCandidate({
      planId: workspace.activePlan.id, fromId: station.fromControlPointId, toId: station.toControlPointId,
      routeContext: workspace.routeContext,
    }, { id: station.id, name: station.name, address: station.address, coordinate: station.coordinate });
    if (inserted) { charging.selectStation(null); revealRoute(); }
    else appToast.info("路线已变化，请等待沿途站点更新");
  };
  const chargingStatus = !chargingEnabled ? "点击图标，在地图上显示全程超充"
    : workspace.routeStatus !== "ready" || charging.loading
      ? (charging.result ? `${charging.result.stations.length} 座超充 · 上次结果` : "")
    : charging.error ? (charging.result ? "更新失败，保留上次站点" : "站点暂不可用")
    : charging.result?.stations.length === 0 ? "全程沿途 2 公里内暂无超充站"
    : `${charging.result?.stations.length ?? 0} 座超充 · 点击地图图标查看${charging.result?.stale ? " · 缓存目录" : ""}`;
  const dismissChargingStation = charging.selectStation;
  useEffect(() => {
    if (!selectedChargingStation) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || (event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable="true"], [role="dialog"]'))) return;
      dismissChargingStation(null);
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [selectedChargingStation, dismissChargingStation]);
  const selectedPlace = points.find((point) => point.id === weatherTargetId);
  const featuredPlace = activeFeaturedRoute?.controlPoints.find((point) => point.id === featuredSelectedControlPointId)
    ?? featuredRouteMarkers.find((point) => point.id === featuredSelectedMarkerId);
  const planningDetail = business === "planning" && Boolean(weatherTarget || selectedChargingStation || selectedLeg);
  const guideDetail = business === "guide" && Boolean(featuredPlace);
  const publication = useRoutePublication(workspace, library, revealRoute);
  const shareButton = !isFeaturedMode && publication.shareButton;
  const routeTitle = temporary ? "新建路线" : workspace.activePlan ? formatPlanDisplayName(catalog.find((plan) => plan.id === workspace.activePlan?.id) ?? workspace.activePlan) : "路线规划";
  const desktopCatalogOpen = business === "catalog" || (!workspace.activePlan && !isFeaturedMode);
  const desktopPanelPage = desktopCatalogOpen ? "catalog" : isFeaturedMode ? "guide" : weatherTarget ? "place" : selectedChargingStation ? "charging" : selectedLeg ? "leg" : "planning";
  const pageKey = searchOpen ? (searchPreviewOpen ? "search-preview" : "search") : planningDetail ? (weatherTarget ? `place:${weatherTarget.id}` : selectedChargingStation ? `charging:${selectedChargingStation.id}` : `leg:${selectedLeg?.id}`) : guideDetail ? `guide-place:${featuredPlace?.id}` : business;
  const title = business === "catalog" ? (
    <>我的路线 {countReady && catalog.length > 0 && <span className="plan-selector__count">{catalog.length}</span>}</>
  ) : business === "guide" ? (featuredPlace?.name ?? activeFeaturedRoute?.name ?? "路线指南") : weatherTarget?.name ?? selectedChargingStation?.name ?? (selectedLeg ? `路段 ${workspace.route!.legs.indexOf(selectedLeg) + 1}` : routeTitle);
  const returnToParent = () => {
    if (planningDetail) { setWeatherTargetId(null); charging.selectStation(null); workspace.clearRouteLegSelection(); }
    else if (guideDetail) clearFeaturedSelection();
    else if (isFeaturedMode) { closeFeaturedRoute(); setBusiness(active ? "planning" : "catalog"); }
    else {
      if (active && !workspace.flushDraft(active.id)) { appToast.fail("暂存失败，请重试后再返回目录"); return; }
      if (temporary) workspace.leavePlan();
      setBusiness("catalog");
    }
  };
  const depth = sharing ? 0 : Number(business !== "catalog") + Number(planningDetail || guideDetail) + Number(searchOpen);
  useWorkspaceNavigation(depth + Number(Boolean(loginPanel)) + Number(publication.panelOpen || publication.sharing), () => {
    if (loginPanel) cancel();
    else if (publication.panelOpen || publication.sharing) publication.closeAction();
    else if (searchOpen) searchRef.current?.close();
    else returnToParent();
  });
  const searchPoints = useMemo(() => results.map(item => ({ ...item.coordinate, name: item.name, address: item.address, id: item.id })), [results]);
  const previewing = searchOpen && searchPoints.length > 0;
  const focusCandidate = useMemo(() => candidate ? { id: candidate.id, sequence: 1 } : null, [candidate]);
  const publicationPanel = !sharing && publication.panelOpen;
  const taskReplaced = loginInSheet || Boolean(publicationPanel);
  const readOnly = sharing || searchOpen || taskReplaced;
  const displayPoints = sharing ? shared.plan?.controlPoints ?? [] : previewing ? searchPoints : isFeaturedMode ? [] : points;
  const noop = () => {};

  return (
    <main
      className={`planning-workspace${isWeatherForecastOpen ? " is-weather-forecast-open" : ""}`}
    >
      <RouteMap
        key={mapEpoch}
        elevationHandle={elevationMapRef}
        providerControl={sharing || taskReplaced ? null :
          <MapProviderSwitch
            provider={workspace.mapProvider}
            loading={workspace.mapStatus === "loading"}
            onProviderChange={workspace.setMapProvider}
          />
        }
        mobileOcclusion={mapOcclusion}
        adapter={workspace.adapter}
        provider={workspace.mapProvider}
        controlPoints={displayPoints}
        partialLegs={sharing ? shared.geometry.partialLegs : previewing || isFeaturedMode ? undefined : workspace.partialLegs}
        route={sharing ? shared.geometry.route : previewing || isFeaturedMode ? null : workspace.route}
        selectedControlPointId={!sharing && previewing ? candidate?.id ?? null : readOnly || isFeaturedMode ? null : workspace.selectedControlPointId}
        selectedRouteLegId={readOnly || isFeaturedMode ? null : workspace.selectedRouteLegId}
        routeUpdating={sharing ? shared.geometry.pending : !isFeaturedMode && workspace.routeStatus !== "ready"}
        focusControlPointRequest={!sharing && previewing ? focusCandidate : sharing || isFeaturedMode ? null : workspace.mapFocusRequest}
        fitRoutePlanRequest={sharing ? shared.plan ? { planId: "preview", sequence: 1 } : null : isFeaturedMode ? null : workspace.fitRoutePlanRequest}
        featuredRouteId={sharing ? null : activeFeaturedRoute?.id ?? null}
        featuredRoads={sharing ? [] : featuredRoads}
        featuredControlPoints={sharing ? [] : featuredControlPoints}
        featuredMarkers={sharing ? [] : featuredMarkers}
        featuredFocusRequest={sharing ? null : featuredFocusRequest}
        chargingStations={sharing ? [] : chargingMarkers}
        chargingFocusRequest={sharing ? null : chargingFocusRequest}
        onSelectChargingStation={readOnly ? noop : selectChargingStation}
        onDoubleClick={readOnly ? noop : addCoordinate}
        onClearRouteLegSelection={readOnly ? noop : () => { charging.selectStation(null); clearMapContextSelection(); }}
        onSelectControlPoint={!sharing && previewing ? id => {
          const item = results.find(row => row.id === id);
          if (item) searchRef.current?.preview(item);
        } : readOnly ? noop : (id) => { charging.selectStation(null); selectMapControlPoint(id); }}
        onSelectRouteLeg={readOnly ? noop : (id) => { charging.selectStation(null); workspace.selectRouteLeg(id); setWeatherTargetId(null); revealRoute(); }}
        onSelectFeaturedControlPoint={readOnly ? noop : (id) => { selectFeaturedControlPoint(id); setBusiness("guide"); }}
        onSelectFeaturedMarker={readOnly ? noop : (id) => { selectFeaturedMarker(id); setBusiness("guide"); }}
        onInsertRouteLegControlPoint={readOnly ? noop : workspace.insertRouteLegControlPoint}
      />


      {sharing && !loginPanel && <SharedRouteLoading access={shared} />}
      {!sharing && !isFeaturedMode && planning ? (
        <RouteCalculationFeedback returning={workspace.returnRouteLoading}
          completed={workspace.partialLegs?.length ?? 0} total={points.length - 1}
          onCancel={workspace.returnRouteLoading ? workspace.toggleReturnRoute : workspace.cancelRouteCalculation} />
      ) : null}

      {workspace.mapStatus === "unavailable" ? (
        <section data-glass="surface" className="map-unavailable widget" role="status">
          <AlertIcon />
          <span>
            <strong>
              {workspace.mapProvider === "amap" ? "高德" : "腾讯"}地图尚未启用
            </strong>
            <small>{workspace.mapMessage}</small>
          </span>
        </section>
      ) : null}

      <WorkspaceTaskSheet pageKey={loginInSheet ? "login" : sharing ? "shared" : publicationPanel ? "publication" : pageKey}
        title={sharing || taskReplaced ? null : title} searchOpen={searchOpen}
        fitMedium={temporary && pageKey === "planning" && !sharing && !taskReplaced && !searchOpen}
        onDismissContent={loginInSheet ? cancel : undefined}
        headerAction={business === "catalog"
          ? <RoutePlanCreateButton onCreate={createPlan} />
          : business === "planning" && !planningDetail ? shareButton : undefined}
        onBack={business === "catalog" ? undefined : returnToParent} onOcclusionChange={setMapOcclusion}>
        {loginPanel}
        {!loginInSheet && !sharing && publication.dialog}
        <div hidden={taskReplaced} className="workspace-current-task">
        {sharing ? <CloudWorkspace access={shared} /> : <>
        <div data-glass="desktop" className={`workspace-route-panels${!isFeaturedMode && selectedChargingStation ? " is-charging" : ""}`} data-view={desktopPanelPage}>
        <div className="workspace-topbar">
          <WorkspaceSheetPage active={searchOpen || !planningDetail && !guideDetail}>
          <GlobalSearch
            key={searchEpoch}
            ref={searchRef}
            onCandidate={setCandidate}
            onResults={setResults}
            catalog={searchIntent.kind === "browse" ? catalog.map(p => ({ id:p.id, name:formatPlanDisplayName(p) })) : []}
            onOpenPlan={loadPlan}
            confirmLabel={searchIntent.kind === "browse" ? "从这里出发" : searchIntent.kind === "replace" ? searchIntent.label : searchIntent.kind === "featured" ? "添加我的标记" : "确认添加"}
            toolbarAction={<AccountEntry placement="toolbar" />}
            onOpenChange={changeSearch}
            onPreviewChange={setSearchPreviewOpen}
            insertionLabel={"label" in searchIntent ? searchIntent.label : undefined}
            onClose={cancelInsertion}
            placeholder={searchPlaceholder}
            placeSearchDisabled={Boolean(searchDisabledReason)}
            placeSearchDisabledReason={searchDisabledReason}
            featuredRoutes={searchIntent.kind === "insert" || searchIntent.kind === "replace" ? [] : featuredRoutes}
            categories={featuredCategories}
            onSearchPlaces={workspace.searchPlaces}
            onSelectPlace={selectSearchPlace}
            onLoadFeaturedRoute={loadFeaturedRoute}
          />
          </WorkspaceSheetPage>
          <WorkspaceSheetPage active={!searchOpen && business === "planning" && !planningDetail}>
          {activeFeaturedRoute ? (
            <FeaturedRouteModeBadge
              routeName={activeFeaturedRoute.name}
              onExit={() => { closeFeaturedRoute(); setBusiness(active ? "planning" : "catalog"); }}
            />
          ) : workspace.activePlan ? null : (
            <div data-glass="desktop" className="workspace-mode widget">
              <LayersIcon />
              <span>地图工作台</span>
            </div>
          )}
          </WorkspaceSheetPage>
        </div>

          {error && <button type="button" onClick={refresh}>{error} · 重试</button>}
          <WorkspaceSheetPage active={!searchOpen && business === "catalog"} desktopActive>
          <RoutePlanSelector
            countReady={countReady}
            catalog={catalog}
            isAccountRoute={id => Boolean(library?.isAccountRoute(id))}
            syncIssue={id => library?.issue(id)}
            headerAction={shareButton}
            onHistory={publication.onHistory}
            catalogStatus={workspace.catalogError
              ? <button type="button" className="route-sync-issue" onClick={workspace.retryCatalog}>本机目录读取失败 · 重试</button>
              : error ? <p role="status">{error}</p>
              : routes.status?.listError
              ? <button type="button" className="route-sync-issue" onClick={() => void library?.refresh()}>路线列表更新失败 · 重试</button>
              : null}
            catalogReady={workspace.catalogReady && !waitingForCatalog}
            activePlan={temporary ? null : workspace.activePlan}
            open={desktopCatalogOpen}
            onOpenChange={(open) => {
              routes.cancelOpen();
              if (open) returnToParent();
              else setBusiness(isFeaturedMode ? "guide" : "planning");
            }}
            contextLabel={temporary ? "新建路线" : activeFeaturedRoute?.name}
            resumeLabel={isFeaturedMode ? "返回路线指南" : workspace.activePlan ? "返回当前规划" : undefined}
            onCreate={createPlan}
            onLoad={loadPlan}
            onRename={workspace.renamePlan}
            onDelete={routes.remove}
          />
          </WorkspaceSheetPage>
        <WorkspaceSheetPage active={!searchOpen && planningDetail && Boolean(weatherTarget)} desktopActive={desktopPanelPage === "place"}>
          {selectedPlace ? <div className="workspace-place-detail">
            <button type="button" className="workspace-place-detail__back" onClick={closeWeatherForecast}>
              <ChevronDownIcon />返回当前路线规划
            </button>
            <p>{selectedPlace.address}</p>
            <div className="workspace-place-detail__actions">
              <Button asChild>
                <a href={createMapNavigationUri({ provider: workspace.mapProvider, to: selectedPlace })}>
                  <ArrowUpRight size={16} aria-hidden="true" />导航到这里
                </a>
              </Button>
              <Button type="button" variant="ghost" className="workspace-place-detail__remove"
                onClick={() => requestControlPointRemoval(selectedPlace.id)}>
                <Trash2 size={16} aria-hidden="true" />删除途经点
              </Button>
            </div>
          </div> : null}
        <div className="workspace-weather-slot">
          {!isFeaturedMode && weatherTarget ? (
            <Suspense
              fallback={(
                <div data-glass="desktop" className="workspace-weather-loading" role="status" aria-label="正在加载天气卡片…">
                  <MobiusLoader size="lg" />
                </div>
              )}
            >
              <WeatherForecastCard
                key={weatherTarget.id}
                target={weatherTarget}
                onClose={closeWeatherForecast}
              />
            </Suspense>
          ) : null}

        </div>
        </WorkspaceSheetPage>

        <WorkspaceSheetPage active={!searchOpen && business === "planning" && Boolean(selectedChargingStation)} desktopActive={desktopPanelPage === "charging"}>
        {!isFeaturedMode && selectedChargingStation ? (
          <Suspense fallback={<section className="route-charging-loading" role="status" aria-label="正在加载充电站详情…"><MobiusLoader size="lg" /></section>}>
            <RouteChargingPanel
              station={selectedChargingStation} provider={workspace.mapProvider}
              stale={!charging.current || Boolean(charging.result?.stale)}
              addDisabledReason={chargingAddDisabledReason}
              onAdd={addChargingStation} onClose={() => charging.selectStation(null)}
            />
          </Suspense>
        ) : null}
        </WorkspaceSheetPage>
        <WorkspaceSheetPage active={!searchOpen && business === "planning" && !planningDetail} desktopActive={desktopPanelPage === "planning"}>
        {!isFeaturedMode && workspace.activePlan ? (
          <>
            <RoutePointGuidance
              pointCount={points.length}
              atLimit={controlPointLimitReached}
              originAddress={workspace.candidateOrigin?.address}
              locating={workspace.startPointStatus === "locating" && !points.length}
              onChangeOrigin={() => {
                if (workspace.startPointStatus === "locating") workspace.chooseOriginManually();
                openEndpoint(0);
              }}
            />
            {points.length > 0 && <Suspense fallback={
              <div className="workspace-section-loading route-address-list-loading" style={{ height: points.length * 112 - 48 }}
                role="status" aria-busy="true" aria-label={planning ? undefined : "正在加载路线地点"}>
                {!planning && <MobiusLoader />}
              </div>
            }>
              <RouteAddressList
                routeActions={<>
                  {publication.issueButton}
                  {points.length >= 2 ? <RouteChargingEntry
                    disabled={!chargingEnabled && (workspace.routeStatus !== "ready" || !workspace.route?.legs.length)}
                    enabled={chargingEnabled} status={chargingStatus} error={Boolean(charging.error)} onRetry={charging.retry}
                    onToggle={() => { setChargingEnabled(!chargingEnabled); charging.selectStation(null); }}
                  /> : null}
                </>}
                onReplaceEndpoint={openEndpoint}
                provider={workspace.mapProvider}
                controlPoints={points}
                includeReturn={workspace.route?.scope === "round-trip"}
                legTravelModes={workspace.activePlan?.legTravelModes}
                selectedControlPointId={workspace.selectedControlPointId}
                selectedRouteLegId={workspace.selectedRouteLegId}
                pendingControlPointId={workspace.pendingControlPointId}
                onSelectControlPoint={(id) => {
                  if (window.matchMedia("(max-width: 760px)").matches) {
                    selectControlPoint(id);
                    setWeatherTargetId(null);
                  } else {
                    selectMapControlPoint(id);
                  }
                }}
                onShowWeather={selectMapControlPoint}
                onSelectRouteLeg={(id) => { charging.selectStation(null); workspace.selectRouteLeg(id); setWeatherTargetId(null); }}
                addWaypointDisabledReason={searchDisabledReason}
                onAppendWaypoint={() => searchRef.current?.open()}
                onAddWaypoint={(fromId, toId) => {
                  if (!workspace.activePlan || searchDisabledReason) return;
                  const from = points.find((point) => point.id === fromId);
                  const to = points.find((point) => point.id === toId);
                  if (!from || !to) return;
                  setWeatherTargetId(null);
                  setIntent({ kind: "insert",
                    planId: workspace.activePlan.id, fromId, toId,
                    label: `正在添加途经点：${from.name} → ${to.name}`,
                  });
                  searchRef.current?.open();
                }}
                onReorder={workspace.reorderControlPoint}
                onRemove={requestControlPointRemoval}
              />
            </Suspense>}
            {points.length >= 2 && (
              <button type="button" className="workspace-add-place workspace-mobile-only" onClick={() => searchRef.current?.open()} disabled={Boolean(searchDisabledReason)}>＋ 添加途经点</button>
            )}
            {(points.length >= 2 || workspace.draftStatus === "failed" || workspace.canUndo) && (
              <section className="route-preferences" aria-label="路线操作">
                <Suspense fallback={<span aria-hidden style={{ height: 44 }} />}>
                  <RouteStrategySelector
                    pointCount={points.length}
                    strategy={workspace.activePlan.strategy}
                    draftStatus={workspace.draftStatus}
                    syncStatus={library?.syncStatus(workspace.activePlan.id)}
                    onRetrySave={workspace.retrySave}
                    canUndo={workspace.canUndo}
                    onStrategyChange={workspace.setStrategy}
                    onUndo={workspace.undo}
                    onHistory={publication.onHistory}
                  />
                </Suspense>
                {!checking && !account && points.length >= 2 && workspace.draftStatus !== "failed" && (
                  <span className="route-preferences__guest">仅在当前浏览器保存 1 条路线，不支持跨设备同步。</span>
                )}
              </section>
            )}
          </>
        ) : null}
        </WorkspaceSheetPage>
        <WorkspaceSheetPage active={!searchOpen && business === "planning" && !weatherTarget} desktopActive={desktopPanelPage === "planning" || desktopPanelPage === "leg"}>
        {selectedLeg && workspace.activePlan ? (
          <Suspense fallback={<div className="workspace-leg-detail route-leg-loading" role="status" aria-label="正在加载路段…">{!planning && <MobiusLoader size="lg" />}</div>}>
            <RouteLegDetail
              index={workspace.route!.legs.indexOf(selectedLeg)}
              from={points.find((point) => point.id === selectedLeg.fromControlPointId)!}
              to={points.find((point) => point.id === selectedLeg.toControlPointId)!}
              mode={getRouteLegTravelMode(workspace.activePlan, selectedLeg.id)}
              provider={workspace.mapProvider} status={workspace.routeStatus}
              error={workspace.routeError} onRetry={workspace.retryRouteCalculation} onBack={returnToParent}
              onModeChange={(mode) => workspace.setRouteLegTravelMode(selectedLeg.id, mode)}
            />
          </Suspense>
        ) : null}
        {!isFeaturedMode && points.length >= 2 && (!workspace.route || workspace.routeStatus === "failed") ? (
          <aside data-glass="desktop" className="route-metrics widget workspace-metrics-loading" aria-label="路线摘要" role="status">
            {workspace.routeStatus === "cancelled" || workspace.routeStatus === "failed" ? (
              <>
                <div className="workspace-metrics-loading__header">
                  <strong>{workspace.routeStatus === "cancelled" ? "已取消规划" : "路线暂不可用"}</strong>
                  <Button type="button" variant="ghost" className="workspace-metrics-loading__retry"
                    onClick={workspace.retryRouteCalculation} disabled={workspace.mapStatus !== "ready" || !workspace.adapter}
                    title={workspace.mapStatus !== "ready" ? "地图连接后可重新规划" : "重新规划"}>
                    <RotateCw size={16} aria-hidden="true" />
                    重新规划
                  </Button>
                </div>
                {workspace.routeStatus === "failed" && <span>{workspace.routeError ?? "请调整途经点或路线偏好后重试。"}</span>}
              </>
            ) : (
              <div className="metric-grid" aria-hidden="true">
                <div className="metric-grid__item"><strong>— 公里</strong></div>
                <div className="metric-grid__item"><strong>— 小时</strong></div>
              </div>
            )}
          </aside>
        ) : null}
        {!isFeaturedMode && workspace.route && workspace.routeStatus !== "failed" ? (
          <RouteMetricsPanel
            route={workspace.route}
            provider={workspace.mapProvider}
            controlPoints={points}
            selectedRouteLegId={workspace.selectedRouteLegId}
            includeReturn={workspace.includeReturn}
            returnRouteLoading={workspace.returnRouteLoading}
            returnRouteError={workspace.returnRouteError}
            stale={workspace.routeStatus !== "ready"}
            onToggleReturn={() => { cancelInsertion(); workspace.toggleReturnRoute(); }}
          />
        ) : null}

        </WorkspaceSheetPage>
        <WorkspaceSheetPage active={!searchOpen && business === "guide" && !guideDetail} desktopActive={desktopPanelPage === "guide"}>
          <button type="button" className="workspace-add-place workspace-mobile-only" onClick={() => searchRef.current?.open()} disabled={Boolean(searchDisabledReason)}>＋ 添加我的标记</button>
        {activeFeaturedRoute ? (
          <Suspense fallback={<div data-glass="desktop" className="featured-route-panel widget workspace-section-loading" role="status" aria-label="正在加载专题路线…"><MobiusLoader size="lg" /></div>}>
            <FeaturedRoutePanel
              provider={workspace.mapProvider}
              route={activeFeaturedRoute}
              markers={featuredRouteMarkers}
              selectedControlPointId={featuredSelectedControlPointId}
              selectedMarkerId={featuredSelectedMarkerId}
              onSelectControlPoint={selectFeaturedControlPoint}
              onSelectMarker={selectFeaturedMarker}
              onRemoveMarker={removeFeaturedMarker}
              onClearMarkers={clearFeaturedMarkers}
              onExit={() => { closeFeaturedRoute(); setBusiness(active ? "planning" : "catalog"); }}
            />
          </Suspense>
        ) : null}

        </WorkspaceSheetPage>
        </div>
        <WorkspaceSheetPage active={!searchOpen && guideDetail} mobileOnly>
          {featuredPlace ? <div className="workspace-place-detail">
            <p>{"region" in featuredPlace ? featuredPlace.region : featuredPlace.address}</p>
            <a href={createMapNavigationUri({ provider: workspace.mapProvider, to: featuredPlace })}>导航到这里</a>
            {"roadCode" in featuredPlace ? <p>{featuredPlace.roadCode} · 官方沿线地点</p> : <button type="button" onClick={() => { removeFeaturedMarker(featuredPlace.id); clearFeaturedSelection(); }}>删除我的标记</button>}
          </div> : null}
        </WorkspaceSheetPage>
        {deleteConfirmationLoaded ? (
          <Suspense fallback={null}>
            <ControlPointDeleteConfirmation
              open={Boolean(deleteCandidate)}
              entireRoute={entireRoute}
              pointName={deleteCandidate?.name ?? null}
              onOpenChange={(open) => {
                if (!open) setDeleteCandidateId(null);
              }}
              onConfirm={confirmControlPointRemoval}
            />
          </Suspense>
        ) : null}

        </>}
        </div>
      </WorkspaceTaskSheet>
      {!sharing && !isFeaturedMode ? <ElevationPanel
        route={workspace.routeStatus === "ready" ? workspace.route : null}
        points={points}
        planId={workspace.activePlan?.id ?? null}
        revision={workspace.routeContext?.sourceRevision ?? 0}
        mapProvider={workspace.mapProvider}
        updating={workspace.routeStatus === "updating"}
        selectedLegId={workspace.selectedRouteLegId}
        onHighlight={highlightElevation}
        onBrowse={browseElevation}
        onFocus={focusElevation}
      /> : null}
    </main>
  );
}
