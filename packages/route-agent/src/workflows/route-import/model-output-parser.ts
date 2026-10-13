import {
  RouteImportError,
  validateRouteExtractionCandidate,
  validateRouteReviewCandidate,
} from "@roadbook/route-import";
import type {
  MatchingEvidence,
  NoteContent,
  RouteExtraction,
  RouteReview,
} from "@roadbook/route-import";
import { RouteAgentError } from "../../runtime/errors.ts";

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new RouteAgentError("invalid_model_output");
  return value as Record<string, unknown>;
}

function records(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > 500)
    throw new RouteAgentError("invalid_model_output");
  return value.map(record);
}

function parseModelJson(content: string): Record<string, unknown> {
  if (content.length > 1024 * 1024)
    throw new RouteAgentError("invalid_model_output");
  try {
    return record(
      JSON.parse(
        content
          .trim()
          .replace(/^```(?:json)?\s*/, "")
          .replace(/\s*```$/, ""),
      ),
    );
  } catch {
    throw new RouteAgentError("invalid_model_output");
  }
}

/** 将领域拒绝映射为模型输出错误，领域包无需认识模型协议。 */
function validateModelCandidate<T>(validate: () => T): T {
  try {
    return validate();
  } catch (error) {
    if (error instanceof RouteImportError && error.code === "invalid_candidate")
      throw new RouteAgentError("invalid_model_output");
    throw error;
  }
}

export function parseModelExtraction(
  content: string,
  note: NoteContent,
): RouteExtraction {
  const data = parseModelJson(content);
  return {
    method: "model",
    ...validateModelCandidate(() =>
      validateRouteExtractionCandidate(
        {
          visits: records(data.visits).map((visit) => ({
            sequence: visit.sequence,
            sourceName: visit.name,
            sourceDay: visit.source_day,
            arrivalMode: visit.arrival_mode,
            evidence: visit.evidence,
          })),
          roadRequirements: records(data.road_requirements).map((road) => ({
            name: road.name,
            fromName: road.from,
            toName: road.to,
            evidence: road.evidence,
          })),
          uncertainties: data.uncertainties,
        },
        note,
      ),
    ),
  };
}

export function parseModelReview(
  content: string,
  evidence: MatchingEvidence,
): RouteReview {
  const data = parseModelJson(content);
  return validateModelCandidate(() =>
    validateRouteReviewCandidate(
      {
        places: records(data.place_decisions).map((place) => ({
          sourceName: place.source_name,
          candidateId: place.candidate_id,
          needsConfirmation: place.needs_confirmation,
          reason: place.reason,
        })),
        roads: records(data.road_decisions).map((road) => ({
          taskId: road.task_id,
          candidateId: road.candidate_id,
          rejectedCandidateIds: road.rejected_candidate_ids,
          reason: road.reason,
        })),
        uncertainties: data.uncertainties,
      },
      evidence,
    ),
  );
}
