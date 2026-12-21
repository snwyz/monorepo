export interface NoteContent {
  id: string;
  title: string;
  text: string;
  images: { url: string }[];
}

export const arrivalModes = Object.freeze([
  "driving",
  "shuttle_bus",
  "walking",
  "cycling",
  "unknown",
] as const);
export type ArrivalMode = (typeof arrivalModes)[number];

export function isArrivalMode(value: unknown): value is ArrivalMode {
  return arrivalModes.some((mode) => value === mode);
}

export interface RouteVisit {
  id: string;
  sequence: number;
  sourceName: string;
  sourceDay: number | null;
  /** 起点没有入站路段；重复经过是独立的经过事件。 */
  arrivalMode: ArrivalMode | null;
  evidence: string;
}

export interface RoadRequirement {
  id: string;
  name: string;
  fromVisitId: string;
  toVisitId: string;
  evidence: string;
}

export interface RouteExtraction {
  method: "rules" | "model" | "rules_fallback";
  visits: RouteVisit[];
  roadRequirements: RoadRequirement[];
  uncertainties: string[];
  excludedActivities: string[];
}

export interface PlaceCandidate {
  id: string;
  name: string;
  coordinate: [number, number];
  district?: string;
  administrativeCode?: string;
  address?: string;
  kind:
    | "city"
    | "town"
    | "scenic_area"
    | "entrance"
    | "parking"
    | "transfer"
    | "other";
  /** 只允许调用方根据来源证据设置，模型不能自行确认入口。 */
  sourceConfirmed?: boolean;
}

export interface PlaceEvidenceTask {
  sourceName: string;
  candidates: PlaceCandidate[];
}

export interface RoadCandidate {
  id: string;
  distanceMeters: number;
  source: "routing" | "reference";
  sections: { ref: string; name?: string; distanceMeters: number }[];
}

export interface RoadEvidenceTask {
  id: string;
  requirementName: string;
  fromName: string;
  toName: string;
  requiredRefs: string[];
  requiredNames?: string[];
  minimumCoverageRatio: number;
  candidates: RoadCandidate[];
}

export interface MatchingEvidence {
  placeTasks: PlaceEvidenceTask[];
  roadTasks: RoadEvidenceTask[];
}

export interface RouteReview {
  places: {
    sourceName: string;
    candidateId: string | null;
    needsConfirmation: boolean;
    reason: string;
  }[];
  roads: {
    taskId: string;
    candidateId: string | null;
    rejectedCandidateIds: string[];
    status: "accepted" | "rejected" | "unresolved";
    coverageRatio: number | null;
    reason: string;
  }[];
  uncertainties: string[];
}

export interface NoteContentSource {
  load(
    shareText: string,
    options: { signal: AbortSignal },
  ): Promise<NoteContent>;
}
