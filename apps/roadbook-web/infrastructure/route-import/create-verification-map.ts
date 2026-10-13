import { AmapWebAdapter, type WebMapCanvas } from "@roadbook/map/web";
import type { ImportedRouteVerificationPreview } from "@/domain/route-import/verification-preview";

export async function createVerificationMap(
  container: HTMLElement,
  data: ImportedRouteVerificationPreview,
  onSelect: (id: string) => void,
  onReady: () => void,
) {
  const adapter = await AmapWebAdapter.create({ key: process.env.NEXT_PUBLIC_AMAP_KEY ?? "" });
  let canvas: WebMapCanvas | undefined;
  const coordinate = ([longitude, latitude]: [number, number]) => ({ latitude, longitude });
  const padding = () => window.matchMedia("(max-width: 760px)").matches
    ? { top: 72, right: 48, bottom: 310, left: 48 }
    : { top: 72, right: 414, bottom: 64, left: 64 };
  const allCoordinates = data.legs.flatMap((leg) => leg.path.map(coordinate));
  const groups = new Map<string, typeof data.visits>();
  data.visits.forEach((visit) => {
    const key = visit.coordinate.join(",");
    groups.set(key, [...(groups.get(key) ?? []), visit]);
  });
  const updateSelection = (selected: string | null) => canvas?.setControlPoints(
    [...groups.values()].map((visits) => ({
      id: visits[0].id,
      name: `${visits[0].source_name}${visits.length > 1 ? `（第${visits.map((visit) => visit.sequence).join("、")}站）` : ""}`,
      ...coordinate(visits[0].coordinate), order: visits[0].sequence,
      selected: visits.some((visit) => visit.id === selected),
    })),
  );
  canvas = adapter.createMap(container, {
    center: coordinate(data.visits[0].coordinate), zoom: 6,
    onMarkerSelect: onSelect,
    onReady: () => { canvas?.fitCoordinates(allCoordinates, { padding: padding(), animated: false }); onReady(); },
  });
  updateSelection(null);
  canvas.setRouteLegs(data.legs.filter((leg) => leg.path.length > 1).map((leg) => ({
    id: leg.id, path: leg.path.map(coordinate),
    // 已有地图契约的灰色虚线用于未核实连接；不赋予公交真实道路语义。
    stale: leg.status === "unverified_shuttle", failed: leg.status === "failed",
  })));
  canvas.fitCoordinates(allCoordinates, { padding: padding(), animated: false });
  return {
    focusVisit(id: string) {
      const visit = data.visits.find((item) => item.id === id);
      if (!visit) return;
      updateSelection(id);
      canvas?.focusCoordinate(coordinate(visit.coordinate), padding());
    },
    fit() { canvas?.fitCoordinates(allCoordinates, { padding: padding(), animated: true }); },
    destroy() { canvas?.destroy(); canvas = undefined; },
  };
}
