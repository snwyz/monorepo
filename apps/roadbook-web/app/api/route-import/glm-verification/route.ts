import { NextRequest, NextResponse } from "next/server";
import { RouteAgentError } from "@roadbook/route-agent";
import {
  assertNote,
  RouteImportError,
  type MatchingEvidence,
  type NoteContent,
} from "@roadbook/route-import";
import {
  createVerificationRouteImportHarness,
  getRouteImportModelStatus,
} from "@/infrastructure/route-import/create-route-import-harness";

export const runtime = "nodejs";

function isLocalVerification(request: NextRequest) {
  const origin = request.headers.get("origin");
  return (
    process.env.NODE_ENV === "development" &&
    ["127.0.0.1", "localhost", "::1", "[::1]"].includes(
      request.nextUrl.hostname,
    ) &&
    (!origin || origin === request.nextUrl.origin)
  );
}

export async function GET(request: NextRequest) {
  if (!isLocalVerification(request)) return new Response(null, { status: 404 });
  return NextResponse.json(getRouteImportModelStatus(), {
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: NextRequest) {
  if (!isLocalVerification(request)) return new Response(null, { status: 404 });
  try {
    const input: {
      stage?: unknown;
      note?: NoteContent;
      evidence?: MatchingEvidence;
    } = await request.json();
    if (
      !input ||
      !["extract", "review"].includes(String(input.stage)) ||
      !input.note
    )
      throw new RouteImportError("invalid_input");
    assertNote(input.note);
    const harness = createVerificationRouteImportHarness({
      extractionMode: "model",
      allowRuleFallback: false,
      maxModelCalls: 1,
      maxOutputTokens: 10000,
      maxRetries: 0,
      timeoutMs: 90000,
    });
    const model = getRouteImportModelStatus().model;
    let output: unknown;
    let metrics;
    if (input.stage === "extract") {
      const result = await harness.extract(input.note, {
        signal: request.signal,
      });
      const { visits, roadRequirements, uncertainties } = result.output;
      output = {
        visits: visits.map((v) => ({
          sequence: v.sequence,
          name: v.sourceName,
          source_day: v.sourceDay,
          arrival_mode: v.arrivalMode ?? "driving",
          evidence: v.evidence,
        })),
        road_requirements: roadRequirements.map((r) => ({
          name: r.name,
          from: visits.find((v) => v.id === r.fromVisitId)?.sourceName,
          to: visits.find((v) => v.id === r.toVisitId)?.sourceName,
          evidence: r.evidence,
        })),
        uncertainties,
      };
      metrics = result;
    } else {
      if (!input.evidence) throw new RouteImportError("invalid_input");
      const result = await harness.review(input.note, input.evidence, {
        signal: request.signal,
      });
      const roads = result.output.roads;
      output = {
        place_decisions: result.output.places.map((p) => ({
          source_name: p.sourceName,
          candidate_id: p.candidateId,
          needs_confirmation: p.needsConfirmation,
          reason: p.reason,
        })),
        road_decisions: roads,
        // 保留单篇实测脚本的道路摘要，核心支持多条道路任务。
        road_decision:
          roads.length === 1
            ? {
                candidate_id: roads[0].candidateId,
                rejected_candidate_id: roads[0].rejectedCandidateIds[0] ?? null,
                reason: roads[0].reason,
              }
            : null,
        uncertainties: result.output.uncertainties,
      };
      metrics = result;
    }
    return NextResponse.json(
      {
        model,
        stage: input.stage,
        output,
        usage: {
          prompt_tokens: metrics.usage.inputTokens,
          completion_tokens: metrics.usage.outputTokens,
          total_tokens: metrics.usage.inputTokens + metrics.usage.outputTokens,
          prompt_tokens_details: {
            cached_tokens: metrics.usage.cachedInputTokens,
          },
          completion_tokens_details: {
            reasoning_tokens: metrics.usage.reasoningTokens,
          },
        },
        usage_complete: metrics.usageComplete,
        elapsed_ms: metrics.elapsedMs,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    if (
      !(error instanceof RouteImportError) &&
      !(error instanceof RouteAgentError)
    )
      return NextResponse.json(
        { error: "invalid_test_input" },
        { status: 400 },
      );
    const status =
      error.code === "invalid_input"
        ? 400
        : error.code === "model_not_configured"
          ? 503
          : 502;
    return NextResponse.json(
      {
        error:
          error.code === "model_not_configured"
            ? "missing_api_key"
            : error.code === "provider_failure"
              ? "model_request_failed"
              : error.code,
        ...(error instanceof RouteAgentError && error.details.httpStatus
          ? {
              http_status: error.details.httpStatus,
              provider_code: error.details.providerCode ?? "unknown",
            }
          : {}),
      },
      { status },
    );
  }
}
