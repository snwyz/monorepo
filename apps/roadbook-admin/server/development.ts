import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { createServer as createViteServer } from "vite";
import { adminServer, localOrigin, type Handler } from "./http";
import type { ReleaseAccess } from "./releases/service";

const noncePlaceholder = "__ROADBOOK_CSP_NONCE__";

export async function developmentServer(run: Handler, access?: ReleaseAccess, root = process.cwd()) {
  const { server } = adminServer(
    async (req, res, nonce) => {
      const path = req.url?.split("?")[0];
      if (path === "/" || path === "/index.html") {
        const template = await readFile(resolve(root, "index.html"), "utf8");
        const html = await vite.transformIndexHtml(req.url!, template);
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(html.replaceAll(noncePlaceholder, nonce));
        return;
      }
      vite.middlewares(req, res, () => {
        res.writeHead(404).end();
      });
    },
    run,
    access,
  );

  // WebSocket 升级不经过普通 HTTP 请求处理器。
  server.on("upgrade", (req, socket) => {
    const origin = localOrigin(server, req);
    if (!origin || req.headers.origin !== origin) socket.destroy();
  });
  const vite = await createViteServer({
    root,
    configFile: resolve("vite.config.ts"),
    appType: "custom",
    plugins: [react()],
    html: { cspNonce: noncePlaceholder },
    optimizeDeps: { entries: ["index.html"] },
    server: {
      middlewareMode: true,
      ws: { server },
      cors: false,
      fs: { strict: true, allow: [resolve(root, "src")] },
      watch: { ignored: ["**/server/**", "**/tests/**", resolve(root, "hmr-test-*/**")] },
    },
  });
  return { server, vite };
}
