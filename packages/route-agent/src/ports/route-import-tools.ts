import type {
  NoteContent,
  RouteExtraction,
  MatchingEvidence,
} from "@roadbook/route-import";

export interface MapEvidenceProvider {
  collect(
    note: NoteContent,
    extraction: RouteExtraction,
    options: { signal: AbortSignal },
  ): Promise<MatchingEvidence>;
}
