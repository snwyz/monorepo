import { MobiusLoader } from "@/components/ui/mobius-loader";
import { Info } from "lucide-react";

interface RoutePointGuidanceProps {
  pointCount: number;
  atLimit: boolean;
  originAddress?: string;
  locating: boolean;
  onChangeOrigin: () => void;
}

export function RoutePointGuidance({ pointCount, atLimit, originAddress, locating, onChangeOrigin }: RoutePointGuidanceProps) {
  const needsStart = !pointCount && !originAddress;
  const desktop = needsStart ? "双击地图选择起点，或搜索地点"
    : pointCount < 2 ? "双击地图选择终点" : "双击地图添加途经点，长按拖拽排序";
  const mobile = needsStart ? "搜索地点选择起点"
    : pointCount < 2 ? "搜索地点选择终点" : "搜索添加途经点，长按拖拽排序";

  return (
    <div className="route-point-guidance">
      {originAddress && (
        <div className="route-point-guidance__origin">
          <span title={originAddress}>从{originAddress}出发</span>
          <button type="button" onClick={onChangeOrigin}>更换起点</button>
        </div>
      )}
      {locating ? (
        <div className="route-point-guidance__origin route-point-guidance__locating">
          <p role="status"><MobiusLoader size="sm" />正在定位</p>
          <button type="button" onClick={onChangeOrigin}>手动选择</button>
        </div>
      ) : (
        <p role="status">
          <Info size={15} aria-hidden="true" />
          {atLimit ? "点位已满，长按拖拽排序" : <>
            <span className="route-point-guidance__desktop">{desktop}</span>
            <span className="workspace-mobile-only">{mobile}</span>
          </>}
        </p>
      )}
    </div>
  );
}
