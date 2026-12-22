import assert from "node:assert/strict";
import { once } from "node:events";
import { appendFile, copyFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { developmentServer } from "../server/development";

async function checkForeignSocket(url: string) {
  // 复用真实地址和令牌，只改变来源。
  await new Promise<void>((accept, reject) => {
    const req = request(url.replace("ws:", "http:"), {
      headers: {
        Origin: "https://example.invalid",
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Protocol": "vite-hmr",
      },
    });
    req.on("upgrade", (_, socket) => {
      socket.destroy();
      reject(new Error("跨来源连接不应升级成功"));
    });
    req.on("response", (res) => {
      res.resume();
      if (res.statusCode === 403) accept();
      else reject(new Error("跨来源握手返回异常状态 " + res.statusCode));
    });
    req.on("error", (error: NodeJS.ErrnoException) =>
      error.code === "ECONNRESET" ? accept() : reject(error),
    );
    req.setTimeout(3000, () => req.destroy(new Error("跨来源连接未被拒绝")));
    req.end();
  });
}

// 仅改写独立副本，避免影响正在使用的后台或覆盖开发者的编辑。
const root = await mkdtemp(resolve("hmr-test-"));
try {
  // 让 Vite 在副本的包目录中独立预构建依赖。
  await copyFile("package.json", resolve(root, "package.json"));
  await copyFile("index.html", resolve(root, "index.html"));
  await cp("src", resolve(root, "src"), { recursive: true });
  await writeFile(resolve(root, "private.ts"), "export const privateValue = true;");
  const { server, vite } = await developmentServer(
    async (environment, request) => {
      assert.equal(environment, "local");
      assert.equal(request.action, "overview");
      return {
        users: 14,
        today: 1,
        week: 7,
        devices: 2,
        unknownSessions: 0,
        plans: 14,
        newPlans: 1,
        deleted: 0,
        shares: 0,
        active: 0,
        googleEnabled: true,
        google: 7,
        email: 7,
        days: Array.from({ length: 14 }, (_, i) => ({
          date: "12/" + (10 + i),
          users: 1,
          plans: 1,
        })),
      };
    },
    undefined,
    root,
  );
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address !== "string");
    const base = "http://127.0.0.1:" + address.port;
    const browser = await chromium.launch({ channel: "chrome" });
    const errors: string[] = [];
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(12000);
      page.on("pageerror", (err) => errors.push(err.message));
      page.on("console", (msg) => {
        if (msg.type() === "error" && !msg.text().includes("404")) errors.push(msg.text().slice(0, 200));
      });
      page.on("response", (res) => {
        if (res.status() >= 400) errors.push(res.status() + " " + new URL(res.url()).pathname);
      });
      const [connected] = await Promise.all([page.waitForEvent("websocket"), page.goto(base)]);
      assert.equal(new URL(connected.url()).host, new URL(base).host);
      const week = page.getByRole("button", { name: "7 天", exact: true });
      await week.click();
      const initial = await page.evaluate(() => performance.timeOrigin);
      const component = resolve(root, "src/overview/Overview.tsx");
      const source = await readFile(component, "utf8");
      assert(source.includes("北京时间"));
      await writeFile(component, source.replace("北京时间", "热更新验证"));
      await page.getByText(/热更新验证/).waitFor();
      assert.equal(await week.getAttribute("aria-pressed"), "true");
      await appendFile(resolve(root, "src/overview/overview.css"), "\n.date { --hmr-check: 42; }\n");
      await page.waitForFunction(
        () =>
          getComputedStyle(document.querySelector(".date")!).getPropertyValue("--hmr-check").trim() === "42",
      );
      assert.equal(await week.getAttribute("aria-pressed"), "true");
      assert.equal(await page.evaluate(() => performance.timeOrigin), initial);
      assert.deepEqual(errors, []);
      console.log("同端口 WebSocket、组件与样式热更新通过，未整页刷新，保留 7 天选项");
      const foreign = { Origin: "https://example.invalid" };
      await checkForeignSocket(connected.url());
      assert.equal((await fetch(base + "/@vite/client", { headers: foreign })).status, 403);
      assert.equal((await fetch(base + "/api", { method: "POST", headers: foreign })).status, 403);
      assert.equal((await fetch(base + "/private.ts")).ok, false);
      assert.equal((await fetch(base + "/@fs/" + resolve(root, "private.ts"))).ok, false);
      console.log("跨来源 WebSocket、资源、接口及非前端源码访问均被拒绝");
    } catch (error) {
      console.error(errors.slice(0, 5));
      throw error;
    } finally {
      await browser.close();
    }
  } finally {
    await vite.close();
    server.close();
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
