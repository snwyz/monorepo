import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { MapCoordinate, WebMapAdapter, WebMapCanvas } from "@roadbook/map/web";
import { afterEach, expect, it, vi } from "vitest";
import { RouteMap } from "./route-map";

afterEach(cleanup);

function mountMap() {
  let finish!: (position: MapCoordinate | null) => void;
  const position = new Promise<MapCoordinate | null>((resolve) => { finish = resolve; });
  const setView = vi.fn();
  const setUserLocation = vi.fn();
  const destroy = vi.fn();
  const canvas = new Proxy({ setView, setUserLocation, destroy } as unknown as WebMapCanvas, {
    get: (target, key) => Reflect.get(target, key) ?? vi.fn(),
  });
  const createMap = vi.fn(() => canvas);
  const adapter = {
    provider: "amap", createMap, resolveAuthorizedLocation: () => position,
    resolveCurrentLocation: vi.fn(), calculateRoute: vi.fn(), calculateDrivingRoute: vi.fn(),
    searchPlaces: vi.fn(), reverseGeocode: vi.fn(), calculateClosedDrivingRoute: vi.fn(),
  } satisfies WebMapAdapter;
  const noop = () => {};
  const view = render(
    <RouteMap
      adapter={adapter} provider="amap" providerControl={null} mobileOcclusion={0}
      controlPoints={[]} route={null} routeUpdating={false}
      selectedControlPointId={null} selectedRouteLegId={null}
      focusControlPointRequest={null} fitRoutePlanRequest={null}
      featuredRouteId={null} featuredRoads={[]} featuredControlPoints={[]}
      featuredMarkers={[]} featuredFocusRequest={null} chargingStations={[]} chargingFocusRequest={null}
      onSelectChargingStation={noop} onDoubleClick={noop} onClearRouteLegSelection={noop}
      onSelectControlPoint={noop} onSelectRouteLeg={noop} onSelectFeaturedControlPoint={noop}
      onSelectFeaturedMarker={noop} onInsertRouteLegControlPoint={noop}
    />,
  );
  return { ...view, createMap, setView, setUserLocation, destroy, finish };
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
