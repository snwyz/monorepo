import { build } from "vite";

export async function buildAssets() {
  const output = await build({ logLevel: "error", build: { write: false } });
  const assets = new Map<string, { data: string | Uint8Array; type: string }>();
  for (const result of Array.isArray(output) ? output : [output]) {
    if (!("output" in result)) continue;
    for (const file of result.output) {
      const type = file.fileName.endsWith(".css")
        ? "text/css"
        : file.fileName === "index.html"
          ? "text/html; charset=utf-8"
          : "text/javascript";
      assets.set(file.fileName === "index.html" ? "/" : "/" + file.fileName, {
        type,
        data: file.type === "chunk" ? file.code : file.source,
      });
    }
  }
  return assets;
}
