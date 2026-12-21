export type * from "./domain/model.ts";
export { arrivalModes } from "./domain/model.ts";
export { RouteImportError } from "./domain/errors.ts";
export type { RouteImportErrorCode } from "./domain/errors.ts";
export { assertNote, assertMatchingEvidence } from "./domain/guards.ts";
export { parseStructuredRoute } from "./parsers/structured-route-parser.ts";
export type { RuleParseResult } from "./parsers/structured-route-parser.ts";
export {
  parseXiaohongshuShareText,
  parseXiaohongshuNoteHtml,
} from "./parsers/xiaohongshu-note-parser.ts";
export { roadCoverage } from "./domain/road-evidence.ts";
export {
  validateRouteExtractionCandidate,
  validateRouteReviewCandidate,
} from "./domain/route-candidate-validation.ts";
