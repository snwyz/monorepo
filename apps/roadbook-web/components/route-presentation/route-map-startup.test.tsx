import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { DrivingRoute, MapCoordinate, WebMapAdapter, WebMapCanvas } from "@roadbook/map/web";
import { afterEach, expect, it, vi } from "vitest";
import type { ControlPoint } from "@/domain/route-planning/model";
import { RouteMap } from "./route-map";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mountMap(controls: ControlPoint[] = []) {
  let finish!: (position: MapCoordinate | null) => void;
  const position = new Promise<MapCoordinate | null>((resolve) => { finish = resolve; });
  const setView = vi.fn();
  const setUserLocation = vi.fn();
  const destroy = vi.fn();
  const setRouteLegs = vi.fn();
  const fitCoordinates = vi.fn();
  const canvas = new Proxy({ setRouteLegs, fitCoordinates, setView, setUserLocation, destroy } as unknown as WebMapCanvas, {
    get: (target, key) => Reflect.get(target, key) ?? vi.fn(),
  });
  const createMap = vi.fn(() => canvas);
  const adapter = {
    provider: "amap", createMap, resolveAuthorizedLocation: () => position,
    resolveCurrentLocation: vi.fn(), calculateRoute: vi.fn(), calculateDrivingRoute: vi.fn(),
    searchPlaces: vi.fn(), reverseGeocode: vi.fn(), calculateClosedDrivingRoute: vi.fn(),
  } satisfies WebMapAdapter;
  const noop = () => {};
  const renderMap = (route: DrivingRoute | null, partialLegs?: DrivingRoute["legs"], routeUpdating = false, points = controls) => (
    <RouteMap
      adapter={adapter} provider="amap" providerControl={null} mobileOcclusion={0}
      controlPoints={points} route={route} partialLegs={partialLegs} routeUpdating={routeUpdating}
      selectedControlPointId={null} selectedRouteLegId={null}
      focusControlPointRequest={null} fitRoutePlanRequest={null}
      featuredRouteId={null} featuredRoads={[]} featuredControlPoints={[]}
      featuredMarkers={[]} featuredFocusRequest={null} chargingStations={[]} chargingFocusRequest={null}
      onSelectChargingStation={noop} onDoubleClick={noop} onClearRouteLegSelection={noop}
      onSelectControlPoint={noop} onSelectRouteLeg={noop} onSelectFeaturedControlPoint={noop}
      onSelectFeaturedMarker={noop} onInsertRouteLegControlPoint={noop}
    />
  );
  const view = render(renderMap(null));
  return { ...view, renderMap, setRouteLegs, fitCoordinates, createMap, setView, setUserLocation, destroy, finish };
}

const point = { latitude: 31, longitude: 103 };

it("先创建地图，未授权时不设置用户位置或展示模拟路网", async () => {
  const map = mountMap();
  expect(map.createMap).toHaveBeenCalledTimes(1);
  expect(map.container.querySelector(".route-map__fallback")).toBeNull();
  await act(async () => map.finish(null));
  expect(map.setUserLocation).not.toHaveBeenCalled();
  expect(map.setView).not.toHaveBeenCalled();
});

it("已授权时在现有地图更新精确位置和层级", async () => {
  const map = mountMap();
  await act(async () => map.finish(point));
  expect(map.createMap).toHaveBeenCalledTimes(1);
  expect(map.setUserLocation).toHaveBeenCalledWith({ coordinate: point, approximate: false });
  expect(map.setView).toHaveBeenCalledWith(point, 14);
});

it("手动缩放后迟到定位只更新位置点", async () => {
  const map = mountMap();
  fireEvent.wheel(map.container.querySelector(".route-map__canvas")!);
  await act(async () => map.finish(point));
  expect(map.setUserLocation).toHaveBeenCalledOnce();
  expect(map.setView).not.toHaveBeenCalled();
});

it("销毁画布后忽略迟到定位", async () => {
  const map = mountMap();
  map.unmount();
  await act(async () => map.finish(point));
  expect(map.destroy).toHaveBeenCalledOnce();
  expect(map.setUserLocation).not.toHaveBeenCalled();
  expect(map.setView).not.toHaveBeenCalled();
});

it("分段预览不移动视野，重算只保留待替换的旧段，完整结果再适配", () => {
  const points = ["a", "b", "c", "d"].map((id, i) => ({ ...point, id, name: id, address: "", longitude: 103 + i }));
  const legs = points.slice(1).map((to, index) => ({
    id: points[index].id + ":" + to.id, fromControlPointId: points[index].id, toControlPointId: to.id,
    distanceMeters: 1000, durationMinutes: 2, trafficLightCount: null, travelMode: "driving" as const,
    path: [points[index], to],
  }));
  const route: DrivingRoute = { legs, scope: "one-way", strategy: "highway", distanceMeters: 3000, durationMinutes: 6, trafficLightCount: null };
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const map = mountMap(points);
  expect(map.fitCoordinates).toHaveBeenCalledOnce();
  map.fitCoordinates.mockClear();
  map.rerender(map.renderMap(null, legs.slice(0, 1), true));
  expect(map.setRouteLegs).toHaveBeenLastCalledWith([expect.objectContaining({ id: "a:b", stale: false })]);
  map.rerender(map.renderMap(null, legs.slice(0, 2), true));
  expect(map.setRouteLegs.mock.lastCall?.[0]).toHaveLength(2);
  expect(map.fitCoordinates).not.toHaveBeenCalled();
  map.rerender(map.renderMap(route));
  expect(map.fitCoordinates).toHaveBeenCalledOnce();
  const path = [points[0], point, points[1]];
  map.rerender(map.renderMap(route, [{ ...legs[0], path }], true));
  expect(map.setRouteLegs).toHaveBeenLastCalledWith([
    expect.objectContaining({ id: "a:b", stale: false, path }),
    expect.objectContaining({ id: "b:c", stale: true }),
    expect.objectContaining({ id: "c:d", stale: true }),
  ]);
  // 起点移到队尾后，旧首段变成末点到起点的连线，单程不能显示它。
  map.rerender(map.renderMap(route, [legs[1]], true, [...points.slice(1), points[0]]));
  expect(map.setRouteLegs).toHaveBeenLastCalledWith([
    expect.objectContaining({ id: "b:c", stale: false }),
    expect.objectContaining({ id: "c:d", stale: true }),
  ]);
  expect(map.fitCoordinates).toHaveBeenCalledOnce();
  expect(map.createMap).toHaveBeenCalledOnce();
});
