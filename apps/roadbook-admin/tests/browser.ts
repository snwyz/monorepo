import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { adminServer } from "../server/http";
import { buildAssets } from "../server/assets";
import type { Command, Environment } from "../src/contracts";
import type { ArchivedJob, ReleaseLog } from "../src/releases/contracts";

const id = "11111111-1111-4111-8111-111111111111";
const created = "2026-12-20T08:00:00.000Z";
const person = {
  id,
  name: "旅行者",
  status: "active",
  created,
  last: created,
  stamp: "1",
  devices: 1,
  unknownSessions: 1,
  plans: 1,
  shares: 1,
  contacts: [
    { source: "email", address: "traveler@example.invalid", verified: created },
    { source: "google", address: "未保存邮箱", verified: null },
  ],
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
        devices: empty ? 0 : 1275,
        unknownSessions: 0,
        googleEnabled: true,
        email: empty ? 0 : 4752,
        google: empty ? 0 : 8448,
        days: dailyUsers.map((users, i) => ({
          date: "12/" + String(i + 8).padStart(2, "0"),
          users: empty ? 0 : users,
          plans: empty ? 0 : dailyPlans[i],
        })),
      };
    case "devices":
      assert.equal(q.id, id);
      return { rows: [{ label: "macOS · Chrome", lastSeen: created, sessions: 2, stamp: "a".repeat(64) }], total: 1 };
    case "users":
      return { rows: [person], total: 1 };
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

const previousImage = "sha256:" + "a".repeat(64);
const publishedImage = "sha256:" + "b".repeat(64);
let live = previousImage;
let remoteReads = 0;
let finishBuild!: () => void;
let appendBuild!: (line: string) => void;
let failBuild = false;
const building = new Promise<void>(resolve => { finishBuild = resolve; });
const savedTasks = new Map<string, ArchivedJob>();
const olderTasks: ArchivedJob[] = [];
const olderVersions = Array.from({ length: 11 }, (_, index) => ({
  image: "sha256:" + index.toString(16).padStart(12, "0") + "d".repeat(52),
  revision: "e".repeat(40),
  at: created,
}));
const savedLines = new Map<string, ReleaseLog[]>();
const { server } = adminServer(await buildAssets(), simulate, {
  history: {
    append(job, source, step, line) {
      savedTasks.set(job.id, { ...structuredClone(job), source, archived:true, observedAt:line.at });
      const key = job.id + step;
      savedLines.set(key, [...(savedLines.get(key) ?? []), line]);
    },
    async list(cursor) {
      const tasks = [...savedTasks.values()].reverse().concat(olderTasks);
      const start = cursor ? tasks.findIndex((task) => task.id === (cursor as { id: string }).id) + 1 : 0;
      const items = tasks.slice(start, start + 10);
      const tail = items.at(-1);
      const next = tail && start + items.length < tasks.length
        ? { id: tail.id, at: tail.events[0].at }
        : null;
      return { items, pending: 0, next };
    },
    async logs(id,step,_,errorsOnly) {
      const lines = savedLines.get(String(id) + String(step)) ?? [];
      return { lines: lines.filter(l => !errorsOnly || l.level === "error"), more:false };
    },
  },
  status: async () => {
    remoteReads++;
    return {
    id: live, image: live, health: "healthy", revision: "c".repeat(40), last: null, switching: false,
    versions: [{ image: previousImage, revision: null, at: null }, ...olderVersions],
    };
  },
  build: async (_, report) => {
    report("types");
    report("tests");
    report("build");
    if (failBuild) {
      report.log("磁盘空间不足", "error");
      throw new Error("不能显示的命令内容");
    }
    appendBuild = report.log;
    report.log("开始构建模拟镜像");
    await building;
    report("upload");
    return "模拟镜像";
  },
  activate: async (plan, _, report) => {
    report("probe");
    live = plan.kind === "publish" ? publishedImage : plan.target;
    return "success";
  },
});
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
    const dialog = page.getByRole("dialog");
    const production = page.getByRole("switch", { name: "线上生产环境" });
    const warning = text("线上生产环境 · 修改会直接影响真实账号和路线");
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
    await page.getByText("traveler@example.invalid").waitFor();
    await page.getByText("已关联此账号").waitFor();
    await button("详情").click();
    await page.locator(".detail").getByText("traveler@example.invalid").waitFor();
    await page.locator(".detail").getByText("已关联此账号").waitFor();
    assert.equal(await button("查看完整邮箱").count(), 0);
    await text("macOS · Chrome").waitFor();
    await text("2 个有效会话").waitFor();
    await button("强制下线").click();
    await button("确认下线").click();
    await text("已撤销该设备的登录会话").waitFor();
    await button("详情").click();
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
    const allowCopy = page.getByRole("switch", { name: "允许他人复制路线" });
    await allowCopy.click();
    await button("预览变更").click();
    await button("确认保存").click();
    await allowCopy.waitFor({ state: "hidden" });
    await production.click();
    await page.getByRole("dialog", { name: "切换到线上生产？" }).waitFor();
    assert.equal(await production.isChecked(), false);
    await dialog.getByRole("button", { name: /取\s*消/ }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await production.isChecked(), false);
    assert.equal(await warning.count(), 0);
    await production.press("Space");
    await button("确认切换").click();
    await warning.waitFor();
    assert(await production.isChecked());
    await text("线上生产").waitFor();
    await text("新增趋势").waitFor();
    await button("用户管理").click();
    await button("详情").click();
    await page.getByLabel("昵称", { exact: true }).fill("合成昵称");
    await button("预览变更").click();
    assert(await button("保存到生产环境").isDisabled());
    await page.getByPlaceholder("请输入「确认生产」").fill("确认生产");
    await button("保存到生产环境").click();
    await page.getByLabel("昵称", { exact: true }).waitFor({ state: "hidden" });
    assert.deepEqual(submitted, ["local:device", "local:plan", "local:share", "production:user"]);
    await button("后端发布").click();
    const versions = page.getByRole("region", { name: "可回滚版本" });
    await versions.getByRole("columnheader", { name: "镜像 ID" }).waitFor();
    assert.equal(await versions.getByRole("button", { name: "回滚到此版本" }).count(), 10);
    await versions.getByText("2", { exact: true }).click();
    await versions.getByText("00000000000a").waitFor();
    assert.equal(await versions.getByRole("button", { name: "回滚到此版本" }).count(), 1);
    await button("回滚到此版本").click();
    await dialog.getByText(olderVersions[10].image, { exact: true }).waitFor();
    await dialog.getByRole("button", { name: /取\s*消/ }).click();
    await dialog.waitFor({ state: "hidden" });
    olderVersions.length = 0;
    await button("刷新状态").click();
    await versions.getByText("暂无其他版本。首次发布时会记录当前健康镜像。").waitFor();
    assert.equal(await versions.locator(".ant-pagination").count(), 0);
    await button("发布到生产").click();
    await dialog.getByText("c".repeat(40), { exact: true }).waitFor();
    assert.equal(await dialog.locator("input").count(), 0);
    assert.equal(live, previousImage);
    await dialog.getByRole("button", { name: /取\s*消/ }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(live, previousImage);
    await button("发布到生产").click();
    await button("确认发布").click();
    const flow = page.locator(".release-flow");
    await flow.locator('[data-step="build"][data-state="running"]').waitFor();
    assert.equal(await flow.locator("li").count(), 7);
    assert.equal(await flow.locator('li[data-state="done"]').count(), 3);
    assert.equal(await flow.locator('li[data-state="pending"]').count(), 3);
    assert(await flow.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
      const context = canvas.getContext("2d")!;
      return context.getImageData(0, 0, canvas.width, canvas.height).data.some(v => v > 0);
    }));
    assert(await button("发布到生产").isDisabled());
    await button("构建镜像 · 查看日志").click();
    await text("开始构建模拟镜像").waitFor();
    await dialog.getByText(/秒没有新输出，仍在监听/).waitFor({ timeout: 8500 });
    appendBuild("依赖下载进度已更新");
    await text("依赖下载进度已更新").waitFor();
    assert.equal(await dialog.getByText(/秒没有新输出/).count(), 0);
    await button("暂停跟随").click();
    await button("跟随最新").click();
    finishBuild();
    await text("本步完成").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await button("回滚到此版本").waitFor();
    assert.equal(await flow.locator('li[data-state="done"]').count(), 7);
    assert.equal(live, publishedImage);
    await page.setViewportSize({ width: 320, height: 850 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "发布页超宽");
    assert(await flow.evaluate(el => el.scrollWidth <= el.clientWidth), "窄屏流程图超宽");
    await button("回滚到此版本").click();
    await dialog.getByText(previousImage, { exact: true }).waitFor();
    assert.equal(await dialog.locator("input").count(), 0);
    assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), "回滚确认框超宽");
    assert.equal(live, publishedImage);
    await button("确认回滚").click();
    await text("暂无其他版本。首次发布时会记录当前健康镜像。").waitFor();
    assert.equal(await flow.locator('li[data-state="done"]').count(), 3);
    assert.equal(await flow.locator('[data-step="build"]').count(), 0);
    assert.equal(live, previousImage);
    await button("健康检查 · 查看日志").click();
    await dialog.getByText("版本切换成功，健康检查通过", { exact: true }).waitFor();
    assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), "日志弹窗超宽");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    failBuild = true;
    await button("发布到生产").click();
    await button("确认发布").click();
    await flow.locator('[data-step="build"][data-state="failed"]').waitFor();
    await button("构建镜像 · 查看日志").click();
    await text("磁盘空间不足").waitFor();
    await button("仅看错误").click();
    assert.equal(await dialog.locator('[data-level="info"]').count(), 0);
    assert.equal(await text("不能显示的命令内容").count(), 0);
    assert.equal(live, previousImage);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    const history = page.locator(".release-history");
    await history.getByRole("columnheader", { name: "执行结果" }).waitFor();
    assert.equal(await history.getByRole("navigation").count(), 0);
    assert.equal(await history.getByText("查看流程与日志").count(), 3);
    await history.getByText("查看流程与日志").first().click();
    await dialog.getByRole("button", { name: "构建镜像 · 查看日志" }).click();
    await text("磁盘空间不足").waitFor();
    await page.getByText(/本机历史记录/).waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".log-console").waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.reload();
    await text("新增趋势").waitFor();
    await text("本地开发").waitFor();
    assert.equal(await production.isChecked(), false);
    const beforeLocalReview = remoteReads;
    olderVersions.push({ image: publishedImage, revision: "e".repeat(40), at: created });
    await button("后端发布").click();
    await button("切换到线上生产").waitFor();
    await text("生产版本 · 只读").waitFor();
    await page.locator("h3").filter({ hasText: "运行镜像" }).getByText("a".repeat(12), {exact:true}).waitFor();
    await text("健康").waitFor();
    await versions.getByText("b".repeat(12), { exact:true }).waitFor();
    assert.equal(remoteReads, beforeLocalReview + 1);
    assert.equal(await versions.getByRole("columnheader", {name: "操作"}).count(), 0);
    await history.getByText("查看流程与日志").first().waitFor();
    assert.equal(await history.getByText("查看流程与日志").count(), 3);
    assert.equal(await button("发布到生产").count(), 0);
    assert.equal(await button("回滚到此版本").count(), 0);
    await history.getByText("查看流程与日志").first().click();
    await dialog.getByRole("button", { name: "构建镜像 · 查看日志" }).click();
    await text("磁盘空间不足").waitFor();
    await page.getByText(/本机历史记录/).waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".log-console").waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await text("本地开发").waitFor();
    const sample = [...savedTasks.values()][0];
    for (let i = 0; i < 8; i++) {
      olderTasks.push({ ...sample, id: "older-" + i, target: "older-commit-" + i });
    }
    await button("刷新记录").click();
    await history.getByText("第 1 页").waitFor();
    assert.equal(await history.getByText("查看流程与日志").count(), 10);
    assert(await button("上一页").isDisabled());
    await button("下一页").click();
    await history.getByText("第 2 页").waitFor();
    assert.equal(await history.getByText("查看流程与日志").count(), 1);
    assert(await button("下一页").isDisabled());
    await button("刷新记录").click();
    await history.getByText("查看流程与日志").click();
    await dialog.getByText("older-commit-7", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await button("上一页").click();
    await history.getByText("第 1 页").waitFor();
    assert.equal(await history.getByText("查看流程与日志").count(), 10);
    assert.equal(remoteReads, beforeLocalReview + 1, "历史翻页和查看日志不应重复查询线上版本");
    olderVersions.length = 0;
    await button("刷新状态").click();
    await versions.getByText("暂无其他版本。首次发布时会记录当前健康镜像。").waitFor();
    assert.equal(remoteReads, beforeLocalReview + 2);
    assert.equal(await page.locator('input[type="password"]').count(), 0);
    for (const width of [320, 390, 768, 961, 1366, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      const toggle = await production.boundingBox();
      assert(toggle && toggle.x >= 0 && toggle.x + toggle.width <= width, "环境开关超出页面");
      if (width > 960) {
        const service = await page.locator("aside .local").boundingBox();
        assert(
          service && toggle.x < service.x + service.width &&
            toggle.y >= service.y - service.height && toggle.y + toggle.height <= service.y,
          "环境开关应位于左下角本机管理服务上方",
        );
      } else {
        const brand = await page.locator("aside .brand").boundingBox();
        assert(
          brand && toggle.x >= brand.x + brand.width &&
            toggle.y >= brand.y && toggle.y + toggle.height <= brand.y + brand.height,
          "窄屏环境开关应位于品牌右侧",
        );
      }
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
    await production.click();
    await button("确认切换").click();
    await warning.waitFor();
    await production.click();
    await page.getByRole("dialog", { name: "切换到本地开发？" }).waitFor();
    assert(await production.isChecked());
    await button("确认切换").click();
    await warning.waitFor({ state: "hidden" });
    assert.equal(await production.isChecked(), false);
    await button("路线管理").click();
    await button("详情").click();
    await page.getByLabel("控制点 1", { exact: true }).waitFor();
    const drawer = page.locator(".ant-drawer-body");
    assert(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth), "窄屏路线详情超宽");
    assert.deepEqual(errors, []);
    console.log("桌面及手机页面、编辑、环境切换、生产确认、后端发布和回滚模拟通过");
  } finally {
    await browser.close();
  }
} finally {
  server.close();
}
