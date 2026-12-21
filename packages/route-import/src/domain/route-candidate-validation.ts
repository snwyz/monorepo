import { RouteImportError } from "./errors.ts";
import { list, record, strings, text } from "./guards.ts";
import { roadCoverage } from "./road-evidence.ts";
import { assertMovementEvidence } from "./movement-evidence.ts";
import { isArrivalMode } from "./model.ts";
import type {
  MatchingEvidence,
  NoteContent,
  RouteExtraction,
  RouteReview,
} from "./model.ts";

function sourceEvidence(value: unknown, note: NoteContent): string {
  const quote = text(value, 500);
  if (!note.text.includes(quote))
    throw new RouteImportError("invalid_candidate");
  return quote;
}

export function validateRouteExtractionCandidate(
  input: unknown,
  note: NoteContent,
): Omit<RouteExtraction, "method"> {
  const data = record(input);
  const visits = list(data.visits).map((item, index) => {
    const v = record(item);
    const suppliedName = text(v.sourceName, 120);
    const quote = sourceEvidence(v.evidence, note);
    // 候选可能采用原文住宿句中的村镇全名，而路线行省略了行政后缀。
    // 只允许原文确实出现的全名，并回到对应证据中的地点名，不作模糊消歧。
    const name = quote.includes(suppliedName)
      ? suppliedName
      : suppliedName.replace(/(?:市|县|镇|乡|村|景区)$/, "");
    if (
      v.sequence !== index + 1 ||
      !note.text.includes(suppliedName) ||
      name.length < 2 ||
      !quote.includes(name) ||
      (v.sourceDay !== null &&
        (!Number.isInteger(v.sourceDay) ||
          Number(v.sourceDay) < 1 ||
          Number(v.sourceDay) > 366)) ||
      !isArrivalMode(v.arrivalMode)
    ) {
      throw new RouteImportError("invalid_candidate");
    }
    return {
      id: `visit-${index + 1}`,
      sequence: index + 1,
      sourceName: name,
      sourceDay: v.sourceDay as number | null,
      arrivalMode: index === 0 ? null : v.arrivalMode,
      evidence: quote,
    };
  });
  if (visits.length < 2) throw new RouteImportError("invalid_candidate");
  assertMovementEvidence(note.text, visits);
  const roadRequirements = list(data.roadRequirements, 500).map(
    (entry, index) => {
      const r = record(entry);
      const name = text(r.name, 120);
      const from = text(r.fromName, 120);
      const to = text(r.toName, 120);
      const quote = sourceEvidence(r.evidence, note);
      if (
        !name
          .split(/[（()）]/)
          .filter(Boolean)
          .some((part) => quote.includes(part))
      )
        throw new RouteImportError("invalid_candidate");
      const matches = visits.filter(
        (v, i) =>
          v.sourceName === from &&
          visits[i + 1]?.sourceName === to &&
          quote.includes(from) &&
          quote.includes(to),
      );
      // 不能静默将同名重复路段关联到第一次经过。
      if (matches.length !== 1) throw new RouteImportError("invalid_candidate");
      const start = matches[0];
      return {
        id: `road-${index + 1}`,
        name,
        fromVisitId: start.id,
        toVisitId: visits[start.sequence].id,
        evidence: quote,
      };
    },
  );
  return {
    visits,
    roadRequirements,
    uncertainties: strings(data.uncertainties),
    excludedActivities: [],
  };
}

export function validateRouteReviewCandidate(
  input: unknown,
  evidence: MatchingEvidence,
): RouteReview {
  const data = record(input);
  const placeItems = list(data.places);
  const roadItems = list(data.roads);
  if (
    placeItems.length !== evidence.placeTasks.length ||
    roadItems.length !== evidence.roadTasks.length
  )
    throw new RouteImportError("invalid_candidate");
  const seenPlaces = new Set<string>();
  const seenRoads = new Set<string>();
  const places = placeItems.map((entry) => {
    const p = record(entry);
    const name = text(p.sourceName, 120);
    const task = evidence.placeTasks.find((t) => t.sourceName === name);
    if (
      !task ||
      seenPlaces.has(name) ||
      typeof p.needsConfirmation !== "boolean"
    )
      throw new RouteImportError("invalid_candidate");
    seenPlaces.add(name);
    const id = p.candidateId === null ? null : text(p.candidateId, 300);
    const candidate = task.candidates.find((c) => c.id === id);
    if (id !== null && !candidate)
      throw new RouteImportError("invalid_candidate");
    return {
      sourceName: name,
      candidateId: id,
      needsConfirmation: p.needsConfirmation || !candidate?.sourceConfirmed,
      reason: text(p.reason),
    };
  });
  const roads: RouteReview["roads"] = roadItems.map((entry) => {
    const r = record(entry);
    const id = text(r.taskId, 300);
    const task = evidence.roadTasks.find((t) => t.id === id);
    if (!task || seenRoads.has(id))
      throw new RouteImportError("invalid_candidate");
    seenRoads.add(id);
    const selected = r.candidateId === null ? null : text(r.candidateId, 300);
    const rejected = strings(r.rejectedCandidateIds);
    if (
      new Set(rejected).size !== rejected.length ||
      rejected.includes(selected ?? "") ||
      rejected.some(
        (candidateId) => !task.candidates.some((c) => c.id === candidateId),
      )
    )
      throw new RouteImportError("invalid_candidate");
    const candidate = task.candidates.find((c) => c.id === selected);
    if (selected !== null && !candidate)
      throw new RouteImportError("invalid_candidate");
    const coverageRatio = candidate ? roadCoverage(task, candidate) : null;
    const satisfied =
      coverageRatio !== null && coverageRatio >= task.minimumCoverageRatio;
    return {
      taskId: id,
      candidateId: satisfied ? selected : null,
      rejectedCandidateIds:
        !satisfied && selected ? rejected.concat(selected) : rejected,
      status: !candidate ? "unresolved" : satisfied ? "accepted" : "rejected",
      coverageRatio,
      reason:
        satisfied || !candidate
          ? text(r.reason)
          : "模型所选道路的主要里程不满足指定道路要求，已拒绝",
    };
  });
  return { places, roads, uncertainties: strings(data.uncertainties) };
}
