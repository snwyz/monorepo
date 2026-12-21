// 移动浏览器可能在网络请求结束前丢失用户手势，先向剪贴板提交异步文本。
export async function copyShareLink(url: Promise<string>): Promise<string | null> {
  const clipboard = navigator.clipboard;
  try {
    if (clipboard?.write && typeof ClipboardItem !== "undefined") {
      const text = url.then(value => new Blob([value], { type: "text/plain" }));
      // 即使浏览器同步拒绝构造或写入，也要接住后续的链接生成错误。
      const writing = (async () => clipboard.write([new ClipboardItem({ "text/plain": text })]))();
      await Promise.all([text, writing]);
    } else {
      const value = await url;
      await clipboard.writeText(value);
    }
    return null;
  } catch {
    // 链接本身生成失败时继续抛出，只有剪贴板失败才进入手动复制。
    return url;
  }
}
