import type { RoadCandidate, RoadEvidenceTask } from "./model.ts";

export function roadCoverage(
  task: RoadEvidenceTask,
  candidate: RoadCandidate,
): number {
  const distance = candidate.sections.reduce((sum, section) => {
    const refs = section.ref.split(/[;,、\s]+/).filter(Boolean);
    const matched =
      task.requiredRefs.some((ref) => refs.includes(ref)) ||
      (task.requiredNames ?? []).some((name) => section.name?.includes(name));
    return sum + (matched ? section.distanceMeters : 0);
  }, 0);
  return Math.min(1, distance / candidate.distanceMeters);
}
