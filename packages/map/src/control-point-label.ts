import type { WebMapControlPoint } from "./web-types";
import { mapOverlayColors } from "./map-overlay-style";

export interface ControlPointLabelVisual {
  source: string;
  width: number;
  height: number;
  anchor: { x: number; y: number };
}

const VISUAL_HEIGHT = 44;
const BADGE_CENTER = VISUAL_HEIGHT / 2;
const NAME_X = 42;
const LABEL_FONT = '600 13px Arial, "PingFang SC", "Microsoft YaHei", sans-serif';
let textMeasurementContext: CanvasRenderingContext2D | null | undefined;

function escapeSvgText(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateLabel(value: unknown, limit = 10) {
  const normalizedValue = typeof value === "string" ? value.trim() : "";
  const characters = Array.from(normalizedValue || "未命名地点");
  return characters.length > limit
    ? `${characters.slice(0, limit).join("")}…`
    : characters.join("");
}

function approximateTextWidth(value: string) {
  return Array.from(value).reduce((width, character) => (
    width + (character.codePointAt(0)! <= 0xff ? 7.5 : 13)
  ), 0);
}

function measureTextWidth(value: string) {
  if (textMeasurementContext === undefined) {
    textMeasurementContext = typeof document === "undefined"
      ? null
      : document.createElement("canvas").getContext("2d");
  }
  if (!textMeasurementContext) return approximateTextWidth(value);
  textMeasurementContext.font = LABEL_FONT;
  return textMeasurementContext.measureText(value).width;
}

export function createControlPointLabelVisual(
  point: Pick<WebMapControlPoint, "name" | "order" | "role" | "labelSide" | "selected">,
): ControlPointLabelVisual {
  const { role, order, selected } = point;
  const showName = role !== "waypoint" || selected;
  const name = showName ? truncateLabel(point.name) : "";
  const width = showName ? NAME_X + Math.ceil(measureTextWidth(name)) + 17 : VISUAL_HEIGHT;
  const onLeft = point.labelSide === "left";
  const badgeX = onLeft ? width - BADGE_CENTER : BADGE_CENTER;
  const nameX = onLeft ? 17 : NAME_X;
  const badge = role === "start" ? "起" : role === "end" ? "终" : String(order);
  const colors = mapOverlayColors;
  const fill = role === "start" ? colors.routeStart
    : role === "end" ? colors.routeEnd
    : selected ? colors.controlPointAccent : colors.surface;
  const ink = fill === colors.surface ? colors.textStrong : colors.surface;
  const border = selected ? "#b5c5ca" : "#e6e9ea";
  const fontSize = badge.length >= 3 ? 10 : 13;
  // 地名与徽标共用一个图形。选中展开地名时，圆心始终落在实际坐标上。
  const pill = showName
    ? `<rect x="7" y="7" width="${width - 14}" height="30" rx="15" fill="${colors.surface}" stroke="${border}" stroke-width="${selected ? 1.5 : 0.75}"/>`
    : "";
  const label = showName
    ? `<text x="${nameX}" y="27" fill="${colors.textStrong}" font-size="13" font-weight="600">${escapeSvgText(name)}</text>`
    : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${VISUAL_HEIGHT}" viewBox="0 0 ${width} ${VISUAL_HEIGHT}" font-family="Arial,'PingFang SC','Microsoft YaHei',sans-serif">
    <defs><filter id="shadow" x="-20%" y="-25%" width="140%" height="160%"><feDropShadow dx="0" dy="1.5" stdDeviation="1.6" flood-color="#17354b" flood-opacity=".18"/></filter></defs>
    <g filter="url(#shadow)">
      ${pill}
      <circle cx="${badgeX}" cy="${BADGE_CENTER}" r="${showName ? 14 : 11}" fill="${fill}" stroke="${fill === colors.surface ? colors.textStrong : colors.surface}" stroke-width="${showName ? 2 : 1.4}"/>
    </g>
    <text x="${badgeX}" y="${BADGE_CENTER + fontSize * 0.36}" text-anchor="middle" fill="${ink}" font-size="${fontSize}" font-weight="700">${badge}</text>
    ${label}
  </svg>`;

  return {
    source: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    width,
    height: VISUAL_HEIGHT,
    anchor: { x: badgeX, y: BADGE_CENTER },
  };
}
