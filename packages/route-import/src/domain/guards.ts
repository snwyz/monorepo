import { RouteImportError } from "./errors.ts";
import type { MatchingEvidence, NoteContent } from "./model.ts";

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new RouteImportError("invalid_candidate");
  return value as Record<string, unknown>;
}

export function text(value: unknown, max = 2000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new RouteImportError("invalid_candidate");
  return value;
}

export function list(value: unknown, max = 500): unknown[] {
  if (!Array.isArray(value) || value.length > max)
    throw new RouteImportError("invalid_candidate");
  return value;
}

export function strings(value: unknown): string[] {
  return list(value, 100).map((entry) => text(entry));
}

export function assertNote(note: NoteContent): void {
  if (
    !note ||
    typeof note.id !== "string" ||
    !note.id ||
    typeof note.title !== "string" ||
    typeof note.text !== "string" ||
    !note.text.trim() ||
    note.text.length > 80000 ||
    !Array.isArray(note.images) ||
    note.images.length > 100 ||
    note.images.some((image) => !image || typeof image.url !== "string")
  ) {
    throw new RouteImportError("invalid_input");
  }
}

export function assertMatchingEvidence(evidence: MatchingEvidence): void {
  const validDistance = (n: unknown) =>
    typeof n === "number" && Number.isFinite(n) && n >= 0;
  const validId = (id: unknown) =>
    typeof id === "string" && !!id.trim() && id.length <= 300;
  try {
    if (
      !evidence ||
      !Array.isArray(evidence.placeTasks) ||
      !Array.isArray(evidence.roadTasks) ||
      evidence.placeTasks.length > 500 ||
      evidence.roadTasks.length > 500
    )
      throw 0;
    if (
      new Set(evidence.placeTasks.map((t) => t.sourceName)).size !==
        evidence.placeTasks.length ||
      new Set(evidence.roadTasks.map((t) => t.id)).size !==
        evidence.roadTasks.length
    )
      throw 0;
    for (const task of evidence.placeTasks) {
      if (
        !validId(task.sourceName) ||
        !Array.isArray(task.candidates) ||
        task.candidates.length > 100 ||
        new Set(task.candidates.map((c) => c.id)).size !==
          task.candidates.length
      )
        throw 0;
      for (const c of task.candidates) {
        if (
          !validId(c.id) ||
          !validId(c.name) ||
          !Array.isArray(c.coordinate) ||
          c.coordinate.length !== 2 ||
          !c.coordinate.every(Number.isFinite) ||
          Math.abs(c.coordinate[0]) > 180 ||
          Math.abs(c.coordinate[1]) > 90 ||
          ![
            "city",
            "town",
            "scenic_area",
            "entrance",
            "parking",
            "transfer",
            "other",
          ].includes(c.kind) ||
          (c.sourceConfirmed !== undefined &&
            typeof c.sourceConfirmed !== "boolean")
        )
          throw 0;
      }
    }
    for (const task of evidence.roadTasks) {
      if (
        !validId(task.id) ||
        !validId(task.requirementName) ||
        !validId(task.fromName) ||
        !validId(task.toName) ||
        !Array.isArray(task.requiredRefs) ||
        task.requiredRefs.some((r) => !validId(r)) ||
        (task.requiredNames !== undefined &&
          (!Array.isArray(task.requiredNames) ||
            task.requiredNames.some((n) => !validId(n)))) ||
        (!task.requiredRefs.length && !task.requiredNames?.length) ||
        !validDistance(task.minimumCoverageRatio) ||
        task.minimumCoverageRatio > 1 ||
        task.minimumCoverageRatio === 0 ||
        !Array.isArray(task.candidates) ||
        task.candidates.length > 100 ||
        new Set(task.candidates.map((c) => c.id)).size !==
          task.candidates.length
      )
        throw 0;
      for (const c of task.candidates) {
        if (
          !validId(c.id) ||
          !validDistance(c.distanceMeters) ||
          c.distanceMeters === 0 ||
          !["routing", "reference"].includes(c.source) ||
          !Array.isArray(c.sections) ||
          c.sections.length > 2000 ||
          c.sections.some(
            (s) =>
              typeof s.ref !== "string" ||
              (s.name !== undefined && typeof s.name !== "string") ||
              !validDistance(s.distanceMeters),
          ) ||
          c.sections.reduce((sum, s) => sum + s.distanceMeters, 0) >
            c.distanceMeters * 1.05
        )
          throw 0;
      }
    }
  } catch {
    throw new RouteImportError("invalid_input");
  }
}
