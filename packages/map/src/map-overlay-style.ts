/**
 * 高德、腾讯地图共用的规划路线与覆盖物配色。
 * 去程色阶见 route-gradient.ts，返程主色见 returnRouteCore。
 * 有效去程从外到内绘制：白色隔离层 → 青蓝至薄荷绿渐变。
 * 使用完整的六位十六进制色值（#RRGGBB），腾讯地图会据此计算未选中路段的透明色。
 * 热门路线 G219／G331／G228 的配色在 featured-route-label.ts 中单独维护。
 */
export const mapOverlayColors = {
  // 共用白色：路线最外层隔离描边、插点引导描边、控制点白底及徽标文字和定位点白环。
  surface: "#ffffff",
  // 未选中控制点标签的地点名称文字。
  textStrong: "#1c1c1e",
  // 近景白字路名和海拔高亮使用更深的颜色保持对比度。
  routeDetail: "#00656d",
  // 去程退后或长度为零时使用的单色。
  routeCore: "#00bdb2",
  // 有效返程的蓝色主线与内芯；普通和选中路段共用。
  returnRouteCore: "#1297ff",
  routeStart: "#36c94a",
  routeEnd: "#ff443e",
  // 选中控制点的外圈和途经点编号底色。
  controlPointAccent: "#0a84ff",
  // 地图上的用户位置点与精度光晕；屏幕中心点的颜色另由 Web CSS 维护。
  location: "#0a84ff",
  // 重新算路期间保留的旧路线：灰色虚线，不绘制有效路线内芯。
  staleRoute: "#8e8e93",
  // 计算失败或不可达路段：红色虚线，不绘制有效路线内芯。
  failedRoute: "#ff3b30",
} as const;

/**
 * 路线基准线宽，单位为屏幕像素，不是地理距离。
 * 有效路线的白边同时保留选段点击区域。
 * normal／selected 为缩放层级 ≤ 13 时的宽度，近景增宽见下方函数。
 */
export const plannedRouteStrokeWidths = {
  // 普通有效路段。
  normal: {
    outline: 12, // 最外层白色隔离描边的总宽度。
    core: 6, // 最上层内芯的总宽度：去程渐变、返程蓝。
  },
  // 当前选中的有效路段，两层同时加粗以突出所选道路。
  selected: {
    outline: 16, // 选中路段的白色隔离描边。
    core: 10, // 选中路段的内芯。
  },
  // 更新中的旧路线，仅绘制白色描边和灰色虚线。
  stale: {
    outline: 9, // 白色隔离描边。
    route: 4, // 灰色虚线主线。
  },
  // 失败路段，仅绘制白色描边和红色虚线。
  failed: {
    outline: 9, // 白色隔离描边。
    route: 5, // 红色虚线主线。
  },
} as const;

/**
 * 根据地图缩放层级计算实际线宽，为近景的固定字号路名留出空间。
 * ≤ 13 级使用基准宽度；13～16 级渐进增宽；≥ 16 级各有效路线层增加 6px。
 * 两层增加相同宽度，保留层间宽差；旧路线与失败路段保持基准宽度。
 */
export function getPlannedRouteStrokeWidths(zoom: number) {
  const progress = Math.max(0, Math.min(1, (zoom - 13) / 3));
  const growth = Math.round(progress * 6);
  return {
    normal: {
      outline: plannedRouteStrokeWidths.normal.outline + growth,
      core: plannedRouteStrokeWidths.normal.core + growth,
    },
    selected: {
      outline: plannedRouteStrokeWidths.selected.outline + growth,
      core: plannedRouteStrokeWidths.selected.core + growth,
    },
    stale: plannedRouteStrokeWidths.stale,
    failed: plannedRouteStrokeWidths.failed,
  };
}
