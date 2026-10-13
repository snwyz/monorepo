export interface ImportedRouteVisit {
  id: string;
  sequence: number;
  source_name: string;
  match_name: string;
  coordinate: [number, number];
  precision: string;
  needs_author_confirmation: boolean;
}

export interface ImportedRouteLeg {
  id: string;
  from_id: string;
  to_id: string;
  from_name: string;
  to_name: string;
  mode: "driving" | "shuttle_bus";
  status: "road_calculated" | "road_reference" | "unverified_shuttle" | "failed";
  path: [number, number][];
  distance_meters: number | null;
  duration_seconds: number | null;
  annotation?: string;
  road_requirement?: { name: string; matched: boolean; matched_distance_meters: number };
}

export interface ImportedRouteVerificationPreview {
  title: string;
  status: "preview_ready" | "partial_preview";
  visits: ImportedRouteVisit[];
  legs: ImportedRouteLeg[];
  driving_distance_meters: number;
  driving_duration_seconds: number | null;
  calculated_driving_legs: number;
  shuttle_legs: number;
  control_point_count: number;
  disclaimer: string;
  reference_driving_legs?: number;
  attribution?: string;
}

export function isImportedRouteVerificationPreview(value: unknown): value is ImportedRouteVerificationPreview {
  if (!value || typeof value !== "object") return false;
  const data = value as ImportedRouteVerificationPreview;
  const coordinate = (point: unknown): point is [number, number] => Array.isArray(point)
    && point.length === 2 && point.every(Number.isFinite)
    && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;
  if (!["preview_ready", "partial_preview"].includes(data.status)
    || typeof data.title !== "string" || typeof data.disclaimer !== "string"
    || !Number.isFinite(data.driving_distance_meters) || data.driving_distance_meters < 0
    || !Array.isArray(data.visits) || data.visits.length < 2
    || data.control_point_count !== data.visits.length
    || !Array.isArray(data.legs) || data.legs.length !== data.visits.length - 1) return false;
  if (!data.visits.every((visit, index) => visit && typeof visit.id === "string"
    && visit.sequence === index + 1 && coordinate(visit.coordinate)
    && typeof visit.source_name === "string" && typeof visit.match_name === "string")
    || new Set(data.visits.map((visit) => visit.id)).size !== data.visits.length) return false;
  return data.legs.every((leg, index) => {
    if (!leg || typeof leg.id !== "string" || leg.from_id !== data.visits[index].id
      || leg.to_id !== data.visits[index + 1].id || !Array.isArray(leg.path)
      || !leg.path.every(coordinate)) return false;
    if (leg.mode === "shuttle_bus") return leg.status === "unverified_shuttle"
      && leg.distance_meters === null && leg.duration_seconds === null && leg.path.length >= 2;
    if (leg.mode !== "driving") return false;
    if (leg.status === "failed") return data.status === "partial_preview";
    return ["road_calculated", "road_reference"].includes(leg.status)
      && leg.path.length >= 2 && typeof leg.distance_meters === "number"
      && Number.isFinite(leg.distance_meters) && leg.distance_meters >= 0;
  });
}
