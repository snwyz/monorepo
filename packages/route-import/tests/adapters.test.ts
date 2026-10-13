import { describe, expect, it, vi } from "vitest";
import { createXiaohongshuPublicNoteAdapter } from "../src/server";
import { note } from "./fixtures";

const request = () => ({
  system: "系统指令",
  user: "测试数据",
  maxOutputTokens: 500,
  signal: new AbortController().signal,
});
describe("公开内容适配器", () => {
  it("公开链接逐跳检查域名，拒绝重定向到内网", async () => {
    const transport = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "https://127.0.0.1/private" },
      }),
    );
    await expect(
      createXiaohongshuPublicNoteAdapter({ fetch: transport }).load(
        "https://xhslink.cn/o/a",
        { signal: request().signal },
      ),
    ).rejects.toMatchObject({ code: "unsupported_link" });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("公开手机页读取正文和图片元数据，不继承登录 Cookie", async () => {
    const html = `<script>window.__INITIAL_STATE__={"data":{"noteData":${JSON.stringify({ id: note.id, title: note.title, desc: note.text })}}}</script>`;
    const transport = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: {
            location: `https://www.xiaohongshu.com/explore/${note.id}`,
          },
        }),
      )
      .mockResolvedValue(new Response(html));
    const result = await createXiaohongshuPublicNoteAdapter({
      fetch: transport,
    }).load("https://xhslink.cn/o/a", { signal: request().signal });
    expect(result.text).toBe(note.text);
    expect(transport.mock.calls[1][1].credentials).toBe("omit");
    expect(transport.mock.calls[1][1].headers["user-agent"]).toContain(
      "iPhone",
    );
  });
});
