import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
const base = process.argv[2] ?? "http://127.0.0.1:4317";
if (new URL(base).hostname !== "127.0.0.1") throw new Error("只允许隔离回环验证服务");
const plan = { id: "synthetic-route", name: "合成路线", strategy: "highway", revision: 3, updatedAt: "2026-10-25T01:00:00.000Z", schemaVersion: 1, controlPoints: [{ id: "point-a", name: "合成起点", address: "测试地址", latitude: 30, longitude: 120 }, { id: "point-b", name: "合成终点", address: "测试地址", latitude: 31, longitude: 121 }], legTravelModes: { "point-a:point-b": "cycling" } };
const archive = JSON.stringify({ format: "roadbook-local-routes", version: 1, coordinates: "gcj02", exportedAt: "2026-10-25T01:00:00.000Z", plans: [plan] });
// 使用机器已有 Chrome，不下载浏览器。
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
 for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) for (const initiallyEmpty of [false, true]) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const page = await context.newPage(); let routeCalls = 0;
  page.on("request", request => { if (/\/api\/(amap|tencent-map)\/route(?:\?|$)/.test(request.url())) routeCalls++; });
  await page.addInitScript(({ plan, initiallyEmpty }) => {
    if (!initiallyEmpty) {
    localStorage.setItem(`roadbook.route-plan.v1.${plan.id}`, JSON.stringify(plan));
    localStorage.setItem("roadbook.route-plan-catalog.v1", JSON.stringify([{ id: plan.id, name: plan.name, updatedAt: plan.updatedAt, schemaVersion: 1, controlPointCount: 2, loadable: true }]));
    }
    window.__archiveCLS = 0; window.__archiveShifts = [];
    new PerformanceObserver(list => { for (const entry of list.getEntries()) if (!entry.hadRecentInput) { window.__archiveCLS += entry.value; window.__archiveShifts.push({ value: entry.value, sources: entry.sources.map(source => ({ tag: source.node?.nodeName, cls: source.node?.className, previous: source.previousRect.toJSON(), current: source.currentRect.toJSON() })) }); } }).observe({ type: "layout-shift", buffered: true });
  }, { plan, initiallyEmpty });
  await page.goto(base, { waitUntil: "networkidle" });
  if (viewport.width < 760) await page.getByRole("button", { name: /我的路线.*保存在此设备/ }).click();
  await page.getByRole("button", { name: "管理已存路线" }).click();
  await page.getByRole("menuitem", { name: "备份与恢复" }).click();
  await page.getByRole("alertdialog").waitFor();
  await page.getByLabel("选择 Roadbook 备份文件（最多 5 MB）").setInputFiles({ name: "synthetic.json", mimeType: "application/json", buffer: Buffer.from(archive) });
  await page.getByText("已识别 1 条路线，确认后保存为新副本。").waitFor();
  await page.getByRole("button", { name: "确认导入副本" }).click();
  await page.getByText("已保存 1 条新副本，请从路线目录主动加载。").waitFor();
  const saved = await page.evaluate(() => ({ catalog: JSON.parse(localStorage.getItem("roadbook.route-plan-catalog.v1")), original: JSON.parse(localStorage.getItem("roadbook.route-plan.v1.synthetic-route")) }));
  assert.equal(saved.catalog.length, initiallyEmpty ? 1 : 2); assert.deepEqual(saved.original, initiallyEmpty ? null : plan); assert.equal(routeCalls, 0);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出全部本机路线" }).click();
  const stream = await (await downloadPromise).createReadStream(); let text = ""; for await (const chunk of stream) text += chunk.toString();
  assert.equal(JSON.parse(text).plans.length, initiallyEmpty ? 1 : 2);
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByRole("alertdialog").waitFor({ state: "hidden" });
  await expect(page.getByRole("button", { name: "管理已存路线" })).toBeFocused();
  console.log(JSON.stringify({ viewport, initiallyEmpty, importedCopies: 1, exportedRoutes: initiallyEmpty ? 1 : 2, routeCalls, cls: await page.evaluate(() => window.__archiveCLS), originalPreserved: true }));
  assert.equal(await page.evaluate(() => window.__archiveCLS), 0, "备份流程 CLS 应为 0");
  await context.close();
 }
} finally { await browser.close(); }
