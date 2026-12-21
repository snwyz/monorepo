import { RouteImportError } from "./errors.ts";
import type { ArrivalMode, RouteVisit } from "./model.ts";

// 只提取原文明确给出的约束。未说明的返程方式不从去程推算。
interface Movement {
  from: string;
  to: string;
  mode?: ArrivalMode;
}

const transport = {
  区间车: "shuttle_bus",
  接驳车: "shuttle_bus",
  步行: "walking",
  徒步: "walking",
  骑行: "cycling",
  自驾: "driving",
} as const;

function movements(line: string, names: ReadonlySet<string>): Movement[] {
  const roundTrip =
    /^([^→⇄（(，,。]{2,120})⇄([^→⇄（(，,。]{2,120})[（(](区间车|接驳车|步行|徒步|骑行|自驾)往返[）)]$/.exec(
      line,
    );
  if (roundTrip) {
    const from = roundTrip[1].trim();
    const to = roundTrip[2].trim();
    const mode = transport[roundTrip[3] as keyof typeof transport];
    return [
      { from, to, mode },
      { from: to, to: from, mode },
    ];
  }
  const trip =
    /^从([\p{Script=Han}A-Za-z0-9·]{2,40}?)(?:乘坐|搭乘|乘|坐)?(区间车|接驳车|步行|徒步|骑行|自驾)(?:前往|到达|去|到)([\p{Script=Han}A-Za-z0-9·]{2,40}?)(?:[，,]\s*(?:最后|然后|再)?(?:回到|返回)(\1|起点|原地))?[。！!]?$/u.exec(
      line,
    );
  if (!trip) return [];
  const [, from, vehicle, to, back] = trip;
  // 自由文本可能含否定、条件或景点活动。仅在两个边界均为完整地名时推断方式。
  if (!names.has(from) || !names.has(to)) return [];
  const result: Movement[] = [
    { from, to, mode: transport[vehicle as keyof typeof transport] },
  ];
  if (back) result.push({ from: to, to: from });
  return result;
}

/** 校验原文中可确定的相邻经过，不信任候选自行截取的证据范围。 */
export function assertMovementEvidence(
  text: string,
  visits: RouteVisit[],
): void {
  const names = new Set(visits.map((visit) => visit.sourceName));
  let start = 0;
  let previousDatedLine: string | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim();
    const line = trimmed.replace(/^D\d+\s*[｜|:：]\s*/i, "");
    // 同一带日期行紧随的无日期摘录是重叠证据。不同日期的重复移动仍分别核对。
    const excerpt = line === trimmed && line === previousDatedLine;
    previousDatedLine = line !== trimmed ? line : undefined;
    if (excerpt) continue;
    const legs = movements(line, names);
    if (!legs.length) continue;
    // 同一行的去返程必须连续，不能拿后续另一趟行程的返程补齐。
    while (
      start + legs.length < visits.length &&
      !legs.every((leg, index) => {
        const arrival = visits[start + index + 1];
        return (
          visits[start + index].sourceName === leg.from &&
          arrival.sourceName === leg.to &&
          (!leg.mode || arrival.arrivalMode === leg.mode)
        );
      })
    )
      start++;
    if (start + legs.length >= visits.length)
      throw new RouteImportError("invalid_candidate");
    start += legs.length;
  }
}
