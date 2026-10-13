import { assertNote } from "../domain/guards.ts";
import type {
  ArrivalMode,
  NoteContent,
  RouteExtraction,
  RouteVisit,
} from "../domain/model.ts";

export type RuleParseResult =
  | { status: "parsed"; extraction: RouteExtraction }
  | { status: "needs_model"; reason: string };

function isRoad(name: string): boolean {
  return (
    !/服务区|停车场|收费站/.test(name) &&
    /公路|高速|独库(?:南段|北段)|^[GS]\d+$/i.test(name)
  );
}

/** 支持有明确日编号和方向符号的路线；遇到无法表示的结构交给模型，不猜测。 */
export function parseStructuredRoute(note: NoteContent): RuleParseResult {
  assertNote(note);
  const lines = note.text
    .split(/\r?\n/)
    .filter((line) => /^\s*D\d+\s*[｜|:：]/i.test(line));
  if (!lines.length)
    return { status: "needs_model", reason: "没有明确的路线分行结构" };
  const extraction: RouteExtraction = {
    method: "rules",
    visits: [],
    roadRequirements: [],
    uncertainties: [],
    excludedActivities: [],
  };
  if (
    note.text
      .split(/\r?\n/)
      .some(
        (line) => /→|⇄|->|➡/.test(line) && !/^\s*D\d+\s*[｜|:：]/i.test(line),
      )
  ) {
    return {
      status: "needs_model",
      reason: "正文还有未归入明确路线行的移动信息",
    };
  }
  let previousDay = 0;
  for (const raw of lines) {
    const match = raw.match(/^\s*D(\d+)\s*[｜|:：]\s*(.+)$/i);
    if (!match)
      return { status: "needs_model", reason: "存在无法识别的路线行" };
    const day = Number(match[1]);
    const route = match[2];
    if (day < previousDay || day < 1 || day > 366)
      return { status: "needs_model", reason: "来源日期顺序需要校验" };
    previousDay = day;
    if (!/→|⇄|->|➡/.test(route)) {
      if (!/骑马|徒步|休整|原地|活动|日落/.test(route))
        return {
          status: "needs_model",
          reason: "单日文字无法确定是否有地点移动",
        };
      extraction.excludedActivities.push(raw.trim());
      const previousVisit = extraction.visits[extraction.visits.length - 1];
      if (previousVisit && !route.includes(previousVisit.sourceName))
        return {
          status: "needs_model",
          reason: "原地活动与上一经过地点的关系不明确",
        };
      continue;
    }
    if (/⇄/.test(route) && /→|->|➡/.test(route))
      return {
        status: "needs_model",
        reason: "单行混合单程与往返需要逐段理解",
      };
    if (/飞机|航班|火车|高铁|骑马/.test(route))
      return { status: "needs_model", reason: "存在不能直接映射的交通方式" };
    const modes: ArrivalMode[] = [];
    if (/区间车|接驳车/.test(route)) modes.push("shuttle_bus");
    if (/徒步|步行/.test(route)) modes.push("walking");
    if (/骑行|自行车/.test(route)) modes.push("cycling");
    if (modes.length > 1)
      return { status: "needs_model", reason: "单行包含多种交通方式" };
    const mode: ArrivalMode = modes[0] ?? "driving";
    const annotations = route.match(/[（(][^）)]*[）)]/g) ?? [];
    if (
      annotations.some(
        (annotation) =>
          !/^[（(](?:区间车|接驳车|步行|徒步|骑行|自行车|自驾)(?:往返)?[）)]$/.test(
            annotation,
          ),
      )
    ) {
      return {
        status: "needs_model",
        reason: "括号中的说明可能包含额外地点或入口信息",
      };
    }
    let tokens = route
      .replace(/[（(][^）)]*[）)]/g, "")
      .split(/→|⇄|->|➡️?/)
      .map((token) => token.trim());
    if (tokens.some((token) => !token || token.length > 120))
      return { status: "needs_model", reason: "地点标记为空或包含复杂说明" };
    if (isRoad(tokens[0]) || isRoad(tokens[tokens.length - 1]))
      return { status: "needs_model", reason: "道路约束缺少关联地点" };
    if (/⇄/.test(route)) tokens = tokens.concat(tokens.slice(0, -1).reverse());
    let from: RouteVisit | undefined;
    let pendingRoads: string[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const name = tokens[i];
      if (isRoad(name)) {
        pendingRoads.push(name);
        continue;
      }
      let visit = extraction.visits[extraction.visits.length - 1];
      // 只合并相邻路线行的交接位置，往返中的重复经过保留。
      if (i !== 0 || visit?.sourceName !== name) {
        visit = {
          id: `visit-${extraction.visits.length + 1}`,
          sequence: extraction.visits.length + 1,
          sourceName: name,
          sourceDay: day,
          arrivalMode: extraction.visits.length ? mode : null,
          evidence: raw.trim(),
        };
        if (
          tokens.some((token) =>
            /然后|再去|返回|如果|可能|附近|住宿|游玩|绕行|以及|或者|[：:；;]/.test(
              token,
            ),
          )
        ) {
          return { status: "needs_model", reason: "地点标记夹杂额外路线叙述" };
        }
        extraction.visits.push(visit);
      }
      for (const road of pendingRoads) {
        if (!from) return { status: "needs_model", reason: "道路约束缺少起点" };
        extraction.roadRequirements.push({
          id: `road-${extraction.roadRequirements.length + 1}`,
          name: road,
          fromVisitId: from.id,
          toVisitId: visit.id,
          evidence: raw.trim(),
        });
      }
      from = visit;
      pendingRoads = [];
    }
  }
  if (extraction.visits.length < 2 || extraction.visits.length > 500)
    return { status: "needs_model", reason: "路线经过数量无法验证" };
  return { status: "parsed", extraction };
}
