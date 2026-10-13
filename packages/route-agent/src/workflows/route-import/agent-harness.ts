import {
  RouteImportError,
  assertMatchingEvidence,
  assertNote,
  parseStructuredRoute,
} from "@roadbook/route-import";
import type {
  MatchingEvidence,
  NoteContent,
  NoteContentSource,
  RouteExtraction,
  RouteReview,
} from "@roadbook/route-import";
import { checkCancellation, RouteAgentError } from "../../runtime/errors.ts";
import type { ModelTokenUsage, RouteModelAdapter } from "../../ports/model.ts";
import type { MapEvidenceProvider } from "../../ports/route-import-tools.ts";
import {
  parseModelExtraction,
  parseModelReview,
} from "./model-output-parser.ts";
import {
  extractionPrompt,
  reviewPrompt,
  ROUTE_IMPORT_SYSTEM,
} from "./prompts.ts";

export interface HarnessPolicy {
  extractionMode?: "rules_first" | "model" | "rules_only";
  maxModelCalls?: number;
  maxOutputTokens?: number;
  maxInputChars?: number;
  timeoutMs?: number;
  /** 默认不重试；启用后失败尝试也消耗 maxModelCalls。 */
  maxRetries?: number;
  retryDelayMs?: number;
  allowRuleFallback?: boolean;
}

export interface HarnessEvent {
  stage: "content" | "extract" | "matching" | "review";
  state: "started" | "completed" | "degraded";
  modelCalls: number;
}

export interface HarnessOptions {
  signal?: AbortSignal;
  onEvent?: (event: HarnessEvent) => void;
}

export interface HarnessResult<T> {
  output: T;
  usage: ModelTokenUsage;
  usageComplete: boolean;
  modelCalls: number;
  elapsedMs: number;
  diagnostics: { stage: string; code: string }[];
}

export interface RouteImportDraft {
  note: NoteContent;
  extraction: RouteExtraction;
  review: RouteReview | null;
  status: "needs_confirmation";
}

interface Context {
  signal: AbortSignal;
  modelCalls: number;
  usage: ModelTokenUsage;
  usageComplete: boolean;
  diagnostics: { stage: string; code: string }[];
  event: (stage: HarnessEvent["stage"], state: HarnessEvent["state"]) => void;
}

const emptyUsage = (): ModelTokenUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cachedInputTokens: 0,
  reasoningTokens: 0,
});

function addUsage(context: Context, usage: ModelTokenUsage): void {
  for (const key of Object.keys(context.usage) as (keyof ModelTokenUsage)[])
    context.usage[key] += usage[key];
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  checkCancellation(signal);
  return new Promise((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      reject(new RouteAgentError("cancelled"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    signal.addEventListener("abort", cancel, { once: true });
  });
}

export function createRouteImportHarness(
  dependencies: {
    model?: RouteModelAdapter;
    contentSource?: NoteContentSource;
    mapEvidence?: MapEvidenceProvider;
  },
  policy: HarnessPolicy = {},
) {
  const settings = {
    extractionMode: "rules_first" as const,
    maxModelCalls: 2,
    maxOutputTokens: 10000,
    maxInputChars: 80000,
    timeoutMs: 90000,
    maxRetries: 0,
    retryDelayMs: 1000,
    allowRuleFallback: true,
    ...policy,
  };
  if (
    !Number.isInteger(settings.maxModelCalls) ||
    settings.maxModelCalls < 0 ||
    settings.maxModelCalls > 10 ||
    !Number.isInteger(settings.maxOutputTokens) ||
    settings.maxOutputTokens < 1 ||
    settings.maxOutputTokens > 128000 ||
    !Number.isInteger(settings.maxRetries) ||
    settings.maxRetries < 0 ||
    settings.maxRetries > 5 ||
    !Number.isFinite(settings.timeoutMs) ||
    settings.timeoutMs <= 0 ||
    settings.timeoutMs > 600000 ||
    !Number.isFinite(settings.retryDelayMs) ||
    settings.retryDelayMs < 0 ||
    settings.retryDelayMs > 60000 ||
    !Number.isInteger(settings.maxInputChars) ||
    settings.maxInputChars < 1 ||
    settings.maxInputChars > 500000 ||
    !["rules_first", "rules_only", "model"].includes(settings.extractionMode)
  )
    throw new RouteAgentError("invalid_input");

  async function execute<T>(
    options: HarnessOptions,
    task: (context: Context) => Promise<T>,
  ): Promise<HarnessResult<T>> {
    if (options.signal) checkCancellation(options.signal);
    const started = Date.now();
    const controller = new AbortController();
    let timeout = false;
    const parentCancel = () => controller.abort();
    options.signal?.addEventListener("abort", parentCancel, { once: true });
    const timer = setTimeout(() => {
      timeout = true;
      controller.abort();
    }, settings.timeoutMs);
    const context: Context = {
      signal: controller.signal,
      modelCalls: 0,
      usage: emptyUsage(),
      usageComplete: true,
      diagnostics: [],
      event(stage, state) {
        checkCancellation(controller.signal);
        try {
          options.onEvent?.({ stage, state, modelCalls: context.modelCalls });
        } catch {
          /* 观察回调不控制任务。 */
        }
      },
    };
    let rejectAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      rejectAbort = () =>
        reject(new RouteAgentError(timeout ? "timeout" : "cancelled"));
      controller.signal.addEventListener("abort", rejectAbort, { once: true });
    });
    try {
      const output = await Promise.race([task(context), aborted]);
      checkCancellation(controller.signal);
      return {
        output,
        usage: context.usage,
        usageComplete: context.usageComplete,
        modelCalls: context.modelCalls,
        diagnostics: context.diagnostics,
        elapsedMs: Date.now() - started,
      };
    } catch (error) {
      if (controller.signal.aborted)
        throw new RouteAgentError(timeout ? "timeout" : "cancelled");
      throw error;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", parentCancel);
      if (rejectAbort)
        controller.signal.removeEventListener("abort", rejectAbort);
    }
  }

  async function modelStep<T>(
    user: string,
    context: Context,
    parse: (content: string) => T,
  ): Promise<T> {
    checkCancellation(context.signal);
    if (!dependencies.model) throw new RouteAgentError("model_not_configured");
    if (user.length + ROUTE_IMPORT_SYSTEM.length > settings.maxInputChars)
      throw new RouteAgentError("budget_exceeded");
    for (let attempt = 0; ; attempt += 1) {
      checkCancellation(context.signal);
      if (context.modelCalls >= settings.maxModelCalls)
        throw new RouteAgentError("budget_exceeded");
      context.modelCalls += 1;
      try {
        const reply = await dependencies.model.generate({
          system: ROUTE_IMPORT_SYSTEM,
          user,
          maxOutputTokens: settings.maxOutputTokens,
          signal: context.signal,
        });
        checkCancellation(context.signal);
        if (reply.usage) addUsage(context, reply.usage);
        else context.usageComplete = false;
        return parse(reply.content);
      } catch (error) {
        checkCancellation(context.signal);
        if (!(error instanceof RouteAgentError)) {
          context.usageComplete = false;
          throw new RouteAgentError("provider_failure");
        }
        if (error.details.usage) addUsage(context, error.details.usage);
        else if (error.code !== "invalid_model_output")
          context.usageComplete = false;
        if (!error.details.retryable || attempt >= settings.maxRetries)
          throw error;
        if (context.modelCalls >= settings.maxModelCalls)
          throw new RouteAgentError("budget_exceeded");
        await pause(
          settings.retryDelayMs * Math.pow(2, attempt),
          context.signal,
        );
      }
    }
  }

  async function extract(
    note: NoteContent,
    context: Context,
  ): Promise<RouteExtraction> {
    assertNote(note);
    context.event("extract", "started");
    const rules = parseStructuredRoute(note);
    if (settings.extractionMode !== "model" && rules.status === "parsed") {
      context.event("extract", "completed");
      return rules.extraction;
    }
    if (settings.extractionMode === "rules_only")
      throw new RouteImportError("content_unavailable");
    try {
      const result = await modelStep(
        extractionPrompt(note),
        context,
        (content) => parseModelExtraction(content, note),
      );
      context.event("extract", "completed");
      return result;
    } catch (error) {
      checkCancellation(context.signal);
      if (!settings.allowRuleFallback || rules.status !== "parsed") throw error;
      context.diagnostics.push({
        stage: "extract",
        code:
          error instanceof RouteAgentError || error instanceof RouteImportError
            ? error.code
            : "provider_failure",
      });
      context.event("extract", "degraded");
      return {
        ...rules.extraction,
        method: "rules_fallback",
        uncertainties: rules.extraction.uncertainties.concat(
          "模型解析失败，使用明确路线行的规则结果，需核对原文",
        ),
      };
    }
  }

  async function review(
    note: NoteContent,
    evidence: MatchingEvidence,
    context: Context,
  ): Promise<RouteReview> {
    assertNote(note);
    assertMatchingEvidence(evidence);
    if (
      evidence.placeTasks.some((t) => !note.text.includes(t.sourceName)) ||
      evidence.roadTasks.some(
        (t) => !note.text.includes(t.fromName) || !note.text.includes(t.toName),
      )
    )
      throw new RouteAgentError("invalid_input");
    context.event("review", "started");
    const result = await modelStep(
      reviewPrompt(note, evidence),
      context,
      (content) => parseModelReview(content, evidence),
    );
    context.event("review", "completed");
    return result;
  }

  return {
    extract: (note: NoteContent, options: HarnessOptions = {}) =>
      execute(options, (context) => extract(note, context)),
    review: (
      note: NoteContent,
      evidence: MatchingEvidence,
      options: HarnessOptions = {},
    ) => execute(options, (context) => review(note, evidence, context)),
    run: (
      input:
        | { note: NoteContent; shareText?: never }
        | { shareText: string; note?: never },
      options: HarnessOptions = {},
    ) =>
      execute(options, async (context): Promise<RouteImportDraft> => {
        let note: NoteContent;
        if (input.note) note = input.note;
        else {
          if (!dependencies.contentSource)
            throw new RouteImportError("content_unavailable");
          context.event("content", "started");
          note = await dependencies.contentSource.load(input.shareText, {
            signal: context.signal,
          });
          checkCancellation(context.signal);
          context.event("content", "completed");
        }
        const extraction = await extract(note, context);
        let reviewed: RouteReview | null = null;
        if (
          settings.extractionMode !== "rules_only" &&
          dependencies.mapEvidence &&
          dependencies.model
        ) {
          try {
            context.event("matching", "started");
            const evidence = await dependencies.mapEvidence.collect(
              note,
              extraction,
              { signal: context.signal },
            );
            checkCancellation(context.signal);
            if (
              extraction.visits.some(
                (v) =>
                  !evidence.placeTasks.some(
                    (t) => t.sourceName === v.sourceName,
                  ),
              )
            )
              throw new RouteAgentError("invalid_input");
            context.event("matching", "completed");
            reviewed = await review(note, evidence, context);
          } catch (error) {
            checkCancellation(context.signal);
            context.diagnostics.push({
              stage: "review",
              code:
                error instanceof RouteAgentError ||
                error instanceof RouteImportError
                  ? error.code
                  : "provider_failure",
            });
            context.event("review", "degraded");
          }
        }
        return {
          note,
          extraction,
          review: reviewed,
          status: "needs_confirmation",
        };
      }),
  };
}
