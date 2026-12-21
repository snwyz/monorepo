import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { adminServer } from "../server/http";
import { buildAssets } from "../server/assets";
import type { Command, Environment } from "../src/contracts";

const id = "11111111-1111-4111-8111-111111111111";
const created = "2026-12-20T08:00:00.000Z";
const person = {
  id,
  name: "旅行者",
  status: "active",
  created,
  last: created,
  stamp: "1",
  sessions: 1,
  plans: 1,
  shares: 1,
  contacts: [{ source: "email", address: "tr•••@example.invalid", verified: created }],
};
const plan = {
  id,
  name: "环湖公路",
  version: 1,
  strategy: "highway",
  ownerName: person.name,
  owner: id,
  created,
  updated: created,
  stamp: "1",
  count: 2,
  scope: "one-way",
  provider: "amap",
  points: ["湖口", "山顶"].map((name, i) => ({
    id: "p" + i,
    name,
    address: "合成测试地点",
    latitude: 30 + i,
    longitude: 120 + i,
    mode: "driving",
  })),
  revisions: [{ version: 1, created, source: "user", name: "环湖公路" }],
};
const share = {
  id,
  plan: id,
  version: 1,
  name: plan.name,
  ownerName: person.name,
  owner: id,
  expires: null,
  created,
  stamp: "1",
  editable: true,
  state: "有效",
  copy: true,
};
// 与设计评审的曲线和身份分布保持一致，列表操作另用单条合成记录。
const dailyUsers = [36, 51, 41, 63, 49, 71, 55, 61, 84, 68, 87, 73, 105, 86];
const dailyPlans = [76, 108, 89, 127, 101, 143, 113, 121, 164, 134, 154, 131, 187, 168];
let empty = false;
const submitted: string[] = [];
async function simulate(environment: Environment, q: Command) {
  switch (q.action) {
    case "overview":
      return {
        users: empty ? 0 : 12846,
        today: empty ? 0 : 86,
        week: empty ? 0 : 564,
        plans: empty ? 0 : 38642,
        newPlans: empty ? 0 : 168,
        deleted: empty ? 0 : 326,
        shares: empty ? 0 : 5268,
        active: empty ? 0 : 4917,
        sessions: empty ? 0 : 1275,
        googleEnabled: true,
        email: empty ? 0 : 4752,
        google: empty ? 0 : 8448,
        days: dailyUsers.map((users, i) => ({
          date: "12/" + String(i + 8).padStart(2, "0"),
          users: empty ? 0 : users,
          plans: empty ? 0 : dailyPlans[i],
        })),
      };
    case "users":
      return { rows: [person], total: 1 };
    case "reveal":
      return [{ ...person.contacts[0], address: "traveler@example.invalid" }];
    case "plans":
      return { rows: [plan], total: 1 };
    case "history":
    case "plan":
      return plan;
    case "shares":
      return { rows: [share], total: 1 };
    case "preview":
      return { changes: [{ field: "合成差异", before: "原值", after: "新值" }] };
    case "commit":
      if (q.edit.entity === "plan") assert.equal(q.edit.values.points?.[0].name, "新起点");
      submitted.push(environment + ":" + q.edit.entity);
      return { ok: true };
    default:
      throw new Error("未模拟的请求");
  }
}

const { server } = adminServer(await buildAssets(), simulate);
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert(address && typeof address !== "string");
const base = "http://127.0.0.1:" + address.port;
try {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("404")) errors.push(msg.text().slice(0, 140));
    });
    page.setDefaultTimeout(4000);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const text = (name: string) => page.getByText(name, { exact: true });
    await page.addInitScript(() => {
      const perf = { lcp: 0, cls: 0 };
      Object.assign(window, { adminPerf: perf });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) perf.lcp = entry.startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEntry & {
          hadRecentInput: boolean;
          value: number;
        })[])
          if (!e.hadRecentInput) perf.cls += e.value;
      }).observe({ type: "layout-shift", buffered: true });
    });
    await page.goto(base + "/");
    await text("新增趋势").waitFor();
    assert.equal(new URL(page.url()).hash, "");
    await page.waitForTimeout(700);
    const perf = await page.evaluate(() =>
      (window as unknown as { adminPerf: { lcp: number; cls: number } }).adminPerf,
    );
    console.log("合成首屏", perf);
    assert.equal(perf.cls, 0, "首屏出现布局偏移");
    await text("64%").waitFor();
    await text("36%").waitFor();
    const trend = page.getByRole("slider", { name: "按日查看新增趋势" });
    assert.equal(await trend.getAttribute("aria-valuemax"), "14");
    await trend.press("Home");
    assert.equal(await trend.getAttribute("aria-valuetext"), "12月8日，新增路线 76，新增用户 36");
    await trend.press("End");
    await text("12月21日").waitFor();
    await trend.press("Escape");
    await page.getByRole("tooltip").waitFor({ state: "hidden" });
    await button("7 天").click();
    assert.equal(await trend.getAttribute("aria-valuemax"), "7");
    await trend.press("Home");
    assert.equal(await trend.getAttribute("aria-valuetext"), "12月15日，新增路线 121，新增用户 61");
    empty = true;
    await button("刷新").click();
    await text("这段时间暂无新增").waitFor();
    assert.equal(await page.locator(".channels li").getByText("—").count(), 2);
    assert.equal(await button("7 天").getAttribute("aria-pressed"), "true", "刷新应保留周期");
    empty = false;
    await button("14 天").click();
    assert.equal(await button("14 天").getAttribute("aria-pressed"), "true");
    await button("查看用户").click();
    const search = page.getByRole("searchbox");
    await search.fill("旅行者");
    const query = page.waitForRequest((request) =>
      request.url() === base + "/api" && request.postDataJSON()?.search === "旅行者",
    );
    await search.press("Enter");
    await query;
    await button("详情").click();
    await button("查看完整邮箱").click();
    await page.getByText("traveler@example.invalid").waitFor();
    await button("关联路线 1").click();
    await button("详情").click();
    await page.getByRole("tab", { name: "历史版本" }).click();
    await button("查看").click();
    await text("环湖公路 · V1").last().waitFor();
    await page.getByRole("tab", { name: "路线详情" }).click();
    await button("新增控制点").click();
    await button("移除控制点").last().click();
    await button("下移").first().click();
    await page.getByLabel("控制点 1", { exact: true }).fill("新起点");
    await button("预览变更").click();
    await button("确认保存").click();
    await page.getByText("变更已保存").waitFor();
    await button("分享管理").click();
    await button("详情").click();
    await page.getByRole("switch").click();
    await button("预览变更").click();
    await button("确认保存").click();
    await page.getByRole("switch").waitFor({ state: "hidden" });
    await button("本地开发").click();
    await text("线上生产").click();
    await button("确认切换").click();
    await text("线上生产环境 · 修改会直接影响真实账号和路线").waitFor();
    await text("新增趋势").waitFor();
    await button("用户管理").click();
    await button("详情").click();
    await page.getByLabel("昵称", { exact: true }).fill("合成昵称");
    await button("预览变更").click();
    assert(await button("保存到生产环境").isDisabled());
    await page.getByPlaceholder("请输入「确认生产」").fill("确认生产");
    await button("保存到生产环境").click();
    await page.getByLabel("昵称", { exact: true }).waitFor({ state: "hidden" });
    assert.deepEqual(submitted, ["local:plan", "local:share", "production:user"]);
    await page.reload();
    await text("新增趋势").waitFor();
    await button("本地开发").waitFor();
    assert.equal(await page.locator('input[type="password"]').count(), 0);
    for (const width of [320, 390, 768, 961, 1366, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      for (const name of ["数据概览", "用户管理", "路线管理", "分享管理"]) {
        await button(name).click();
        await page.locator(name === "数据概览" ? ".trend" : ".directory").waitFor();
        if (name === "数据概览") {
          if (width === 390 || width === 768) {
            // 在响应返回之前量取两个占位面板，避免仅靠首屏 CLS 遗漏视口下方的偏移。
            const panels = () => page.locator(".charts > *").evaluateAll((items) =>
              items.map((item) => [item.getBoundingClientRect().top, item.clientHeight]),
            );
            let before: number[][] = [];
            await page.route(base + "/api", async (route) => {
              await page.getByRole("status", { name: "正在读取概览" }).waitFor();
              before = await panels();
              await route.continue();
            }, { times: 1 });
            const refreshed = page.waitForResponse(base + "/api");
            await button("刷新").click();
            await refreshed;
            await trend.waitFor();
            assert.deepEqual(await panels(), before, width + " 刷新前后面板位置或高度不一致");
          }
          const labels = await page.locator(".trend-date:visible").evaluateAll((dates) =>
            dates.map((date) => date.getBoundingClientRect()),
          );
          assert(
            labels.length >= 4 && labels.every((r, i) => !i || r.left >= labels[i - 1].right),
            width + " 日期重叠",
          );
        } else {
          await button("详情").waitFor();
          const action = await button("详情").boundingBox();
          assert(action && action.x >= 0 && action.x + action.width <= width, width + " 详情入口不可见");
        }
        assert(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          name + " 页面超宽",
        );
      }
    }
    await page.setViewportSize({ width: 320, height: 800 });
    await button("路线管理").click();
    await button("详情").click();
    await page.getByLabel("控制点 1", { exact: true }).waitFor();
    const drawer = page.locator(".ant-drawer-body");
    assert(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth), "窄屏路线详情超宽");
    assert.deepEqual(errors, []);
    console.log("桌面及手机页面、单个邮箱显示、控制点编辑、分享编辑、环境切换及生产确认模拟通过");
  } finally {
    await browser.close();
  }
} finally {
  server.close();
}
