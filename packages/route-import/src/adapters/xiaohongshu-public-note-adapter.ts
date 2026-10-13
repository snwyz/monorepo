import { checkCancellation, RouteImportError } from "../domain/errors.ts";
import type { NoteContentSource } from "../domain/model.ts";
import {
  isAllowedNoteUrl,
  parseXiaohongshuNoteHtml,
  parseXiaohongshuShareText,
} from "../parsers/xiaohongshu-note-parser.ts";
import { readLimitedText } from "./http.ts";

export function createXiaohongshuPublicNoteAdapter(
  options: { fetch?: typeof fetch } = {},
): NoteContentSource {
  const transport = options.fetch ?? globalThis.fetch;
  return {
    async load(shareText, { signal }) {
      let url = parseXiaohongshuShareText(shareText);
      for (let redirects = 0; redirects <= 5; redirects += 1) {
        checkCancellation(signal);
        if (!isAllowedNoteUrl(url))
          throw new RouteImportError("unsupported_link");
        let response: Response;
        try {
          response = await transport(url.href, {
            redirect: "manual",
            credentials: "omit",
            cache: "no-store",
            signal,
            headers: {
              "user-agent":
                "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
            },
          });
        } catch {
          checkCancellation(signal);
          throw new RouteImportError("content_unavailable");
        }
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get("location");
          if (response.body) await response.body.cancel();
          if (!location) throw new RouteImportError("content_unavailable");
          try {
            url = new URL(location, url);
          } catch {
            throw new RouteImportError("unsupported_link");
          }
          continue;
        }
        if (
          !response.ok ||
          !/\/(?:explore|discovery\/item)\/([a-f0-9]{24})(?:\/|$)/i.test(
            url.pathname,
          )
        ) {
          if (response.body) await response.body.cancel();
          throw new RouteImportError("content_unavailable");
        }
        const noteId = url.pathname.match(
          /\/(?:explore|discovery\/item)\/([a-f0-9]{24})/i,
        )?.[1];
        return parseXiaohongshuNoteHtml(
          await readLimitedText(response, 2 * 1024 * 1024, signal),
          noteId,
        );
      }
      throw new RouteImportError("content_unavailable");
    },
  };
}
