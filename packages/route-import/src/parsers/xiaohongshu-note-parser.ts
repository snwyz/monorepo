import { RouteImportError } from "../domain/errors.ts";
import type { NoteContent } from "../domain/model.ts";

export function isAllowedNoteUrl(url: URL): boolean {
  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    (url.hostname === "xhslink.cn" ||
      url.hostname === "xiaohongshu.com" ||
      url.hostname.endsWith(".xiaohongshu.com"))
  );
}

export function parseXiaohongshuShareText(shareText: string): URL {
  if (typeof shareText !== "string" || shareText.length > 10000)
    throw new RouteImportError("invalid_input");
  const urls = shareText.match(/https:\/\/[^\s<>"“”]+/g) ?? [];
  for (const value of urls) {
    try {
      const url = new URL(value.replace(/[，。；,;）)]+$/, ""));
      if (isAllowedNoteUrl(url)) return url;
    } catch {
      /* 分享文案中的其他内容不是支持的链接。 */
    }
  }
  throw new RouteImportError("unsupported_link");
}

function readJsonObject(source: string, start: number): unknown {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}" && --depth === 0) {
      try {
        return JSON.parse(source.slice(start, i + 1));
      } catch {
        break;
      }
    }
  }
  throw new RouteImportError("content_unavailable");
}

/** 只读取公开手机页中的笔记 JSON；不执行外围 JS，不接触登录状态。 */
export function parseXiaohongshuNoteHtml(
  html: string,
  expectedNoteId?: string,
): NoteContent {
  if (html.length > 2 * 1024 * 1024)
    throw new RouteImportError("content_too_large");
  const state = html.match(
    /window\.__INITIAL_STATE__\s*=\s*([\s\S]*?)<\/script>/,
  )?.[1];
  if (!state) throw new RouteImportError("content_unavailable");
  const pattern = /"data"\s*:\s*\{\s*"noteData"\s*:\s*\{/g;
  while (pattern.exec(state) !== null) {
    const value = readJsonObject(state, pattern.lastIndex - 1);
    if (!value || typeof value !== "object") continue;
    const note = value as Record<string, unknown>;
    if (
      typeof note.title !== "string" ||
      typeof note.desc !== "string" ||
      !note.desc.trim()
    )
      continue;
    const identities = [note.id, note.noteId].filter(
      (id): id is string => typeof id === "string" && !!id,
    );
    if (expectedNoteId && identities.some((id) => id !== expectedNoteId))
      throw new RouteImportError("content_unavailable");
    const id = identities[0] ?? expectedNoteId;
    if (!id || note.desc.length > 80000)
      throw new RouteImportError("content_unavailable");
    const images: { url: string }[] = [];
    for (const item of Array.isArray(note.imageList) ? note.imageList : []) {
      if (!item || typeof item !== "object") continue;
      const image = item as Record<string, unknown>;
      const value = image.url ?? image.urlDefault;
      if (typeof value !== "string") continue;
      try {
        const url = new URL(value);
        if (
          ["http:", "https:"].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          url.hostname.endsWith(".xhscdn.com")
        ) {
          url.protocol = "https:";
          images.push({ url: url.href });
        }
      } catch {
        /* 无效图片 URL 不进入后续 OCR。 */
      }
    }
    return {
      id,
      title: note.title,
      text: note.desc,
      images: images.slice(0, 100),
    };
  }
  throw new RouteImportError("content_unavailable");
}
