// 在内存中打包合成入口，浏览器仅可读取本次打包结果及模拟响应。
import { build } from "vite";
import { chromium, expect } from "@playwright/test";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const bundles = await build({
  configFile: false, envFile: false, publicDir: false, logLevel: "error",
  resolve: { alias: { "@": process.cwd(), "@roadbook/map/web": resolve("../../packages/map/src/web.ts") } },
  define: { "process.env": "{}" },
  build: { write: false, minify: false, cssCodeSplit: false,
    rollupOptions: { input: resolve("tests/workspace-browser.tsx") } },
});
const assets = new Map([bundles].flat().flatMap(b => b.output).map(item => ["/"+item.fileName,item]));
const entry = [...assets.keys()].find(path => assets.get(path).isEntry);
const style = [...assets.keys()].find(path => path.endsWith(".css"));
async function loginWithEmailCode(page) {
  const dialog = page.getByRole("dialog", { name: "登录 Roadbook" });
  await dialog.getByRole("combobox", { name: "邮箱" }).fill("receiver@example.com");
  await dialog.getByRole("button", { name: "获取验证码" }).click();
  await dialog.getByText("验证码已发送，请查收邮件。").waitFor();
  await dialog.getByLabel("邮箱验证码").fill("386241");
  await dialog.getByRole("button", { name: "登录", exact: true }).click();
}

const browser = await chromium.launch({ channel: "chrome" });
try {
  const shareOnly = process.argv.includes("--share-only");
  for (const width of shareOnly ? [390,1366] : [760,761,390,1366]) {
    const page = await browser.newPage({ viewport: { width, height:844 }, reducedMotion:"reduce" });
    page.setDefaultTimeout(3500);
    const errors = [], requests = [];
    let account = null;
    const content = {name:"合成路线", strategy:"highway", scope:"one-way", provider:"amap", legTravelModes:{},
      controlPoints:[1,2].map(i => ({ id:"p"+i, latitude:30, longitude:100+i, name:"地点"+i, address:"测试" }))};
    const copy = { id:"copy", version:1, name:content.name, updatedAt:"2026-12-18T00:00:00Z" };
    page.on("pageerror", e => errors.push(e.message.slice(0,120)));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://localhost") return route.abort();
      if (url.pathname === "/" || url.pathname.startsWith("/s/")) return route.fulfill({contentType:"text/html", body:
        `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${style}"><body><script type="module" src="${entry}"></script>`});
      if (["/shared-route-mobius.webp", "/shared-route-mobius.gif"].includes(url.pathname)) {
        requests.push(url.pathname);
        return route.fulfill({ path: "public" + url.pathname });
      }
      if (url.pathname === "/featured-routes/golden-grand-loop.svg") {
        return route.fulfill({ path: "public/featured-routes/golden-grand-loop.svg", contentType: "image/svg+xml" });
      }
      const item = assets.get(url.pathname);
      if (item) return route.fulfill({ contentType:item.code ? "text/javascript":"text/css", body:item.code ?? item.source });
      requests.push(url.pathname);
      if (url.pathname === "/api/auth/context") return route.fulfill({json:{ csrf:"csrf", nonce:"test", emailEnabled:true, googleClientId:null }});
      if (url.pathname === "/api/auth/session") return route.fulfill({json:{account}});
      if (url.pathname === "/api/shared-routes") return route.fulfill({json:{version:3, content, allowFork:true, sharerAlias:"旅行者 A7D302"}});
      if (url.pathname === "/api/auth/email/code") {
        return route.fulfill({json:{challengeId:"test", expiresAt:Date.now()+300000, resendAt:Date.now()+60000, deliveryStatus:"sent"}});
      }
      if (url.pathname === "/api/auth/email/verify") {
        account = {id:"receiver", displayName:"接收者"};
        return route.fulfill({json:{account}});
      }
      if (account) {
        if (url.pathname === "/api/shared-routes/fork") return route.fulfill({json:copy});
        if (url.pathname === "/api/route-plans") return route.fulfill({json:{plans:[copy],before:null}});
        if (url.pathname === "/api/route-plans/copy") return route.fulfill({json:{...copy,content}});
        if (url.pathname === "/api/route-plans/copy/shares") return route.fulfill({json:route.request().method() === "GET"
          ? {shares:[],before:null} : {id:"copy",version:1,shareId:"synthetic",token:"bB_0-zXY1234567890cdeQ"}});
        if (url.pathname === "/api/auth/logout") { account = null; return route.fulfill({json:{account:null}}); }
      }
      return route.abort();
    });
    try {
      if (width === 390 || width === 1366) {
        await verifySharedTrajectory(page, content, width);
        if (shareOnly) {
          account = {id:"receiver", displayName:"接收者"};
          await verifySharedMapControls(page, width);
        }
        assert.deepEqual(errors, []);
        if (shareOnly) continue;
      }
      await page.goto("http://localhost/");
      const button = name => page.getByRole("button",{name,exact:true});
      await button("新建规划").waitFor();
      assert.equal(await button("打开全局搜索").count(),1);
      const layout = await page.locator(width <= 760 ? ".workspace-task-sheet" : ".workspace-route-panels").boundingBox();
      assert(layout && layout.x >= 0 && layout.x + layout.width <= width && (width <= 760 ? layout.y > 220 : layout.x === 16));
      const checkPanel = async selector => {
        if (width <= 760) return;
        const panel = await page.locator(selector).boundingBox();
        const tools = await page.locator(".map-controls").boundingBox();
        assert(panel && panel.x === 16 && panel.y === 16, selector);
        assert(tools && panel.y + panel.height <= tools.y, "工作面板遮挡地图工具");
      };
      const checkLogin = async background => {
        const login = page.getByRole("dialog", { name: "登录 Roadbook" });
        assert.equal(await login.evaluate(node => node.matches(":modal")), width > 760);
        if (width <= 760) return;
        const box = await login.boundingBox();
        assert(box && Math.abs(box.x * 2 + box.width - width) <= 2);
        assert(Math.abs(box.y * 2 + box.height - page.viewportSize().height) <= 2);
        await checkPanel(background);
      };
      await checkPanel(".workspace-route-panels");
      const map = await page.locator("[data-created]").elementHandle();
      await button("打开全局搜索").click();
      const search = page.getByRole("searchbox");
      if (width > 760) {
        await page.locator(".featured-route-card img").first().evaluate(image => image.decode());
        assert.equal(await page.locator(".global-search__header kbd").count(), 0);
        assert.equal(await search.getAttribute("placeholder"), "搜索地点或路线");
        const categories = page.locator(".search-category-row");
        assert(await categories.evaluate(row => row.scrollWidth <= row.clientWidth));
        const labels = await categories.getByRole("button").evaluateAll(items => items.map(item => item.offsetTop));
        assert.equal(new Set(labels).size, 2);
        const card = page.locator(".featured-route-card").first();
        assert(await card.evaluate(node => {
          const preview = node.querySelector("img").getBoundingClientRect();
          const title = node.querySelector("strong").getBoundingClientRect();
          return preview.width === 76 && title.left > preview.right && node.scrollWidth <= node.clientWidth;
        }));
        await button("G228").click();
        assert.equal(await search.inputValue(), "G228");
        await page.locator(".search-route-result").first().waitFor();
        await button("清空搜索").click();
        assert(await search.evaluate(node => node === document.activeElement));
        await card.click();
        await button("关闭路线预览").click();
        await card.waitFor();
      }
      await search.fill("正在搜索");
      await button("登录账号").click();
      await button("关闭登录").waitFor();
      await checkLogin(".workspace-route-panels");
      await button("关闭登录").click();
      assert.equal(await page.getByRole("searchbox").inputValue(),"正在搜索");
      await button("返回上级").click();
      const catalogStyle = width <= 760 ? await mobilePanelStyle(page) : null;
      await button("新建规划").click();
      const guidance = page.locator(".route-point-guidance p:visible");
      const preference = page.getByRole("combobox", {name:/路线偏好/});
      const checkGuidance = async expected => {
        await guidance.waitFor();
        assert.equal(await guidance.innerText(),expected);
        assert(await guidance.evaluate(el => el.offsetHeight <= 21 && el.scrollWidth <= el.clientWidth));
        assert.equal(await page.locator(".workspace-endpoints:visible, .address-list__hint:visible").count(),0);
        assert.equal(await page.getByText("选择起点和终点后自动保存").count(),0);
      };
      await checkGuidance(width <= 760 ? "搜索地点选择起点" : "双击地图选择起点，或搜索地点");
      if (catalogStyle) {
        assert.deepEqual(await mobilePanelStyle(page), catalogStyle, "目录和规划页应共用面板、标题和搜索样式");
        assert(await page.locator(".workspace-task-sheet").evaluate(el => el.getBoundingClientRect().top > innerHeight - 240));
      }
      if (width === 390) {
        await page.locator("[data-created]").dblclick({position:{x:190,y:130}});
        await checkGuidance("搜索地点选择起点");
      }
      for (const word of ["甲","乙"]) {
        if (width === 1366 && word === "乙") {
          await page.evaluate(() => {
            const original = Storage.prototype.setItem;
            Storage.prototype.setItem = function(key,value) {
              if (key.startsWith("roadbook.route-plan.v1.")) {
                Storage.prototype.setItem = original;
                throw new DOMException("模拟存储空间不足", "QuotaExceededError");
              }
              return original.call(this,key,value);
            };
          });
        }
        assert.equal(await preference.count(),0);
        assert.equal(await page.locator(".workspace-add-place:visible, .route-plan-append:visible, .address-row__drag:visible").count(),0);
        await button("打开全局搜索").click();
        await page.getByRole("searchbox").fill(word);
        await page.locator(".search-place-result").first().click();
        assert.equal(await page.evaluate(() => localStorage.getItem("roadbook.route-plan-catalog.v1")),null);
        await page.locator(".workspace-confirm-place").click();
        await button("打开全局搜索").waitFor();
        if (word === "甲") {
          await checkGuidance(width <= 760 ? "搜索地点选择终点" : "双击地图选择终点");
          await verifyStartPointMenu(page);
        }
      }
      await checkGuidance(width <= 760 ? "搜索添加途经点，长按拖拽排序" : "双击地图添加途经点，长按拖拽排序");
      await verifyWaypointAxis(page);
      if (width === 1366) {
        await button("重试暂存").click();
        await button("重试暂存").waitFor({state:"hidden"});
      }
      if (width === 390 || width === 1366) {
        await button("分享").click();
        await button("复制链接").click();
        await button("关闭登录").click();
        assert(!requests.some(path => path.endsWith("/shares")));
      }
      await verifyStartPointMenu(page);
      await button("乙的更多操作").click();
      await button("替换终点").click();
      await search.waitFor();
      await page.waitForFunction(() => document.activeElement?.getAttribute("type") === "search");
      await button("返回上级").click();
      await preference.click();
      await page.getByRole("option", {name:"不走高速"}).click();
      await page.getByRole("combobox", {name:"路线偏好，当前不走高速"}).waitFor();
      await page.waitForFunction(() => JSON.parse(localStorage.getItem("roadbook.route-plan-catalog.v1") ?? "[]").length === 1);
      await page.getByText("仅在当前浏览器保存 1 条路线，不支持跨设备同步。", {exact:true}).waitFor();
      assert.equal(await page.getByText(/登录并同步|同步到账号|开启自动同步/).count(), 0);
      if (width <= 760) await verifyStickySearch(page);
      if (width === 390) await verifyTouchEditing(page);
      await checkPanel(".workspace-route-panels");
      assert(await map.evaluate(el => el.isConnected && el.dataset.created === "1"));
      if (width > 760) {
        await button("乙的更多操作").click();
        await button("删除乙").click();
        await page.getByText("删除整条路线？").waitFor();
        await button("取消").click();
        await button("乙的更多操作").waitFor();
      }
      await page.goBack();
      await button("新建规划").waitFor();
      if (width > 760) {
        await page.getByRole("button", {name:/加载路线/}).first().click();
        if (width === 1366) {
          await button("乙的更多操作").click();
          await button("替换终点").click();
          await search.fill("新终点");
          await page.locator(".search-place-result").first().click();
          await page.locator(".workspace-confirm-place").click();
          await button("新终点的更多操作").waitFor();
          assert.equal(await page.locator(".address-row").count(),2);
          const rows = page.locator(".address-row__select");
          const from = await rows.first().boundingBox(), to = await rows.last().boundingBox();
          await page.mouse.move(from.x+40,from.y+24);
          await page.mouse.down();
          await page.locator(".address-sequence.is-dragging").waitFor();
          await page.mouse.move(to.x+40,to.y+28,{steps:12});
          await page.mouse.up();
          await rows.first().getByText("新终点",{exact:true}).waitFor();
          await verifyStartPointMenu(page);
        }
        const removalTarget = width === 1366 ? "新终点" : "乙";
        await button(removalTarget + "的更多操作").click();
        await button("删除" + removalTarget).click();
        await button("删除").click();
        await button("新建规划").waitFor();
        assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("roadbook.route-plan-catalog.v1"))),[]);
      }
      if (width === 1366) {
        await button("新建规划").click();
        const canvas = page.locator("[data-created]");
        await canvas.dblclick({position:{x:600,y:300}});
        await page.locator(".address-row").first().waitFor();
        await checkGuidance("双击地图选择终点");
        await canvas.dblclick({position:{x:850,y:340}});
        await page.locator(".address-row").nth(1).waitFor();
        await checkGuidance("双击地图添加途经点，长按拖拽排序");
        await page.locator(".address-row__more").last().click();
        await page.getByText("取消本次选点", {exact:true}).waitFor();
        assert(await page.locator(".route-point-menu button").evaluate(item =>
          item.offsetHeight === 44 && item.scrollWidth <= item.clientWidth), "取消选点应完整显示在一行");
        assert.equal(await button("替换终点").count(), 0);
        await page.keyboard.press("Escape");
      }
      // 同一窗口此前可能在允许动效时访问过分享页，只检查本次导航。
      const shareRequestStart = requests.length;
      await page.goto("http://localhost/s/aB_0-zXY1234567890cdeQ?plan=private");
      await button("保存到我的路线").waitFor();
      const sharedPanel = page.locator('section[aria-label="分享路线"]');
      assert.equal(await sharedPanel.getByText("Roadbook", {exact:true}).count(), 0);
      await sharedPanel.getByRole("button", {name:"返回地图"}).waitFor();
      assert(await sharedPanel.evaluate(el => el.scrollWidth <= el.clientWidth));
      await sharedPanel.getByText("共 2 站").waitFor();
      const poster = sharedPanel.locator('img[src$="/shared-route-mobius.webp"]');
      await poster.evaluate(img => img.decode());
      // 解码完成时封面可能仍处在开场缩放的第一帧，等展开后再比较动静图。
      await poster.evaluate(img => Promise.all(img.parentElement.getAnimations().map(effect => effect.finished)));
      const size = await poster.boundingBox();
      const cover = await poster.locator("..").boundingBox();
      const title = await sharedPanel.getByRole("heading", {name:"合成路线"}).boundingBox();
      assert(cover && title && title.y > cover.y && title.y + title.height < cover.y + cover.height,
        "路线标题应叠在渐隐的光轨背景上");
      assert(await poster.locator("..").evaluate(node => getComputedStyle(node).maskImage.includes("linear-gradient")));
      assert(!requests.slice(shareRequestStart).includes("/shared-route-mobius.gif"), "减少动态效果时不应加载动图");
      if (width === 390 || width === 1366) {
        await page.emulateMedia({ reducedMotion: "no-preference" });
        const motion = sharedPanel.locator('img[src$="/shared-route-mobius.gif"]');
        await motion.evaluate(img => img.decode());
        assert.deepEqual(await motion.boundingBox(), size);
        await button("暂停封面动效").click();
        assert.equal(await motion.count(), 0);
        await button("播放封面动效").click();
        await motion.waitFor();
        await page.emulateMedia({ reducedMotion: "reduce" });
        await motion.waitFor({ state: "detached" });
      }
      assert(await sharedPanel.evaluate(el => el.scrollWidth <= el.clientWidth));
      const sharer = sharedPanel.getByText("旅行者 A7D302", {exact:true});
      await sharer.waitFor();
      assert(await sharer.evaluate(el => el.scrollWidth <= el.clientWidth));
      await page.getByRole("heading", { name:"合成路线" }).waitFor();
      await button("保存到我的路线").click();
      await button("关闭登录").waitFor();
      await checkLogin('section[aria-label="分享路线"]');
      await button("关闭登录").click();
      await button("保存到我的路线").waitFor();
      assert(requests.includes("/api/shared-routes"));
      assert(!requests.some(path => /shared-routes\/fork|route-plans/.test(path)));
      await checkPanel('section[aria-label="分享路线"]');
      if (width === 390 || width === 1366) {
        await button("保存到我的路线").click();
        await loginWithEmailCode(page);
      } else {
        account = {id:"receiver", displayName:"接收者"};
        await page.reload();
        await button("保存到我的路线").waitFor();
        assert(!requests.includes("/api/shared-routes/fork"));
        assert(!requests.includes("/api/route-plans"));
        await button("保存到我的路线").click();
      }
      await page.locator(".address-row__more").first().waitFor();
      await page.getByRole("combobox", {name:/路线偏好/}).waitFor();
      assert.equal(await page.getByText(/跨设备同步|登录并同步|同步到账号|开启自动同步|正在同步/).count(), 0);
      assert.equal(new URL(page.url()).search,"");
      assert.equal(requests.filter(path => path === "/api/shared-routes/fork").length,1);
      await page.evaluate(() => {
        window.deliveries = [];
        Object.defineProperty(navigator, "clipboard", {value:{ writeText: async url => window.deliveries.push(["copy", url]) }});
        Object.defineProperty(navigator, "share", {value:async ({url}) => window.deliveries.push(["share", url])});
      });
      const shareDialog = page.getByRole("dialog", { name: "分享路线" });
      await button("分享").click();
      await shareDialog.getByRole("heading", {name:"合成路线"}).waitFor();
      assert(await shareDialog.evaluate(el => el.matches(":modal") && el.scrollWidth <= el.clientWidth));
      await shareDialog.getByText("共 2 站").waitFor();
      await shareDialog.getByText(/^旅行者 [A-F0-9]{6}$/).waitFor();
      assert(!requests.includes("/api/route-plans/copy/shares"));
      assert.deepEqual(await page.evaluate(() => window.deliveries), []);
      if (width <= 760) await button("关闭分享弹窗").click();
      else await page.keyboard.press("Escape");
      await shareDialog.waitFor({state:"detached"});
      assert(!requests.includes("/api/route-plans/copy/shares"));
      await button("分享").click();
      await button("复制链接").click();
      await shareDialog.waitFor({state:"detached"});
      assert.deepEqual(await page.evaluate(() => window.deliveries), [["copy", "http://localhost/s/bB_0-zXY1234567890cdeQ"]]);
      assert.equal(requests.filter(path => path === "/api/route-plans/copy/shares").length,1);
      assert.equal(await button("生成分享链接").count(),0);
      await page.locator(".address-row__more").first().waitFor();
      if (width > 760) {
        await page.keyboard.press("Control+k");
        await search.waitFor();
        const avatar = await button("账号：接收者").boundingBox();
        assert(avatar && avatar.width === 44 && avatar.height === 44);
        await button("返回上级").click();
      }
      await button("账号：接收者").click();
      await button("退出登录").click();
      await button("登录账号").waitFor();
      assert.equal(await page.getByText("合成路线",{exact:true}).count(),0);
      if (width === 390) await verifyMobileCatalog(page);
      if (width === 1366) {
        await page.getByRole("button", {name:/加载路线/}).first().click();
        await page.locator(".route-preferences__guest").waitFor();
        const uploads = [];
        await page.route("**/api/route-plans", route => {
          if (route.request().method() !== "POST") return route.fallback();
          uploads.push(route.request().postDataJSON());
          return route.fulfill({json:{id:"active",version:1}});
        });
        await button("登录账号").click();
        await loginWithEmailCode(page);
        await page.locator(".route-preferences__guest").waitFor({state:"hidden"});
        await page.waitForFunction(() => Object.keys(localStorage).some(key =>
          key.startsWith("roadbook:account-routes:") && JSON.parse(localStorage.getItem(key)).remoteId === "active"));
        assert.equal(uploads.length, 1);
        assert.equal(uploads[0].content.controlPoints.length, 2);
        assert.equal(await page.getByText(/跨设备同步|登录并同步|同步到账号|开启自动同步|正在同步/).count(), 0);
      }
      assert.deepEqual(errors,[]);
      console.log(width, "目录、搜索、建档、地图复用、返回、游客查看、只读、副本、再次分享和退出通过");
    } catch(e) {
      console.log(width, errors.slice(0,3), (await page.locator("body").innerText()).slice(0,200));
      throw e;
    } finally { await page.close(); }
  }
} finally { await browser.close(); }

async function verifySharedMapControls(page, width) {
  await page.goto("http://localhost/s/aB_0-zXY1234567890cdeQ");
  const tools = page.locator(".map-controls");
  const save = page.getByRole("button", {name:"保存到我的路线"});
  await save.waitFor();
  assert.equal(await tools.locator(".map-provider-switch__trigger, .map-controls__divider").count(), 0);
  await tools.getByRole("button", {name:"定位到当前位置"}).click();
  await page.getByText("已定位到当前位置", {exact:true}).waitFor();
  await save.click();
  await page.locator(".address-row__more").first().waitFor();
  const toggle = tools.getByRole("button", {name:/展开地图切换/});
  await toggle.click();
  await tools.getByRole("button", {name:"腾讯", exact:true}).click();
  await page.locator('[aria-label="腾讯地图路线工作区"]').waitFor();
  await tools.getByRole("button", {name:"腾讯地图，展开地图切换"}).waitFor();
  console.log(width, "分享页隐藏切换与分隔线，定位可用，保存副本后切换腾讯地图通过");
}

async function verifySharedTrajectory(page, content, width) {
  const controlPoints = Array.from({length:7}, (_, i) => ({
    id:"s"+i, latitude:30, longitude:100+i, name:"合成地点"+i, address:"测试",
  }));
  if (width > 760) await page.emulateMedia({ reducedMotion:"no-preference" });
  let release;
  const ready = new Promise(resolve => { release = resolve; });
  let reads = 0, requests = 0, revoked = false, offline = false;
  const preview = async route => {
    reads++;
    await ready;
    if (offline) return route.fulfill({status:503,json:{}});
    return revoked ? route.fulfill({status:404,json:{}}) :
      route.fulfill({json:{version:1, content:{ ...content, controlPoints }, allowFork:true, sharerAlias:"旅行者 A7D302"}});
  };
  const leg = async route => {
    const index = requests++;
    const [from, to] = controlPoints.slice(index, index + 2);
    await new Promise(resolve => setTimeout(resolve, 850));
    const polyline = [from,to].map(p => p.longitude + "," + p.latitude).join(";");
    return route.fulfill({ headers:{"X-Route-Cache-Ttl-Ms":"60000"}, json:{
      status:"1", route:{paths:[{distance:"1000",duration:"120",steps:[{polyline}]}]},
    } });
  };
  await page.route("**/api/shared-routes", preview);
  await page.route("**/api/amap/route?*", leg);
  await page.goto("http://localhost/s/aB_0-zXY1234567890cdeQ");
  const panel = page.getByRole("region", {name:"分享路线"});
  const checkLoading = async text => {
    const indicator = page.getByRole("status").filter({hasText:text});
    await indicator.waitFor();
    const ring = indicator.locator('svg[data-slot="spinner"]');
    assert.deepEqual(await ring.evaluate(svg => [
      svg.clientWidth, svg.clientHeight, svg.lastElementChild.getAnimations().length,
    ]), [30, 16, width > 760 ? 1 : 0], "分享进度应使用中号环并遵守减少动态效果设置");
    assert(await indicator.evaluate(node => {
      const box = node.getBoundingClientRect();
      return Math.abs(box.x * 2 + box.width - innerWidth) < 2 &&
        Math.abs(box.y * 2 + box.height - innerHeight) < 2 && getComputedStyle(node).pointerEvents === "none";
    }), "分享进度应位于屏幕中央且不拦截操作");
  };
  await checkLoading("正在加载路线…");
  await panel.locator("img").first().evaluate(image => image.decode());
  assert((await panel.boundingBox()).height >= 140);
  assert.equal(await panel.getByText(/正在加载路线/).count(), 0);
  const poster = panel.locator('img[src$=".webp"]');
  assert((await poster.boundingBox()).width < (await panel.boundingBox()).width);
  if (width <= 760) {
    const handle = page.getByRole("button", {name:/调整面板高度/});
    await handle.press("ArrowUp");
    await checkLoading("正在加载路线…");
    await handle.press("ArrowDown");
  } else {
    await poster.evaluate(img => Promise.all(img.parentElement.getAnimations().map(effect => effect.finished)));
  }
  const timing = page.evaluate(() => new Promise(resolve => {
    const started = performance.now();
    let first, shift = 0;
    const observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) if (!entry.hadRecentInput) shift += entry.value;
    });
    observer.observe({type:"layout-shift"});
    const inspect = () => {
      const count = Number(document.querySelector("[data-drawn]")?.dataset.drawn);
      if (count && !first) first = performance.now() - started;
      if (count !== 6) return requestAnimationFrame(inspect);
      const elapsed = performance.now() - started;
      requestAnimationFrame(() => {
        observer.disconnect();
        resolve({ first:Math.round(first), elapsed:Math.round(elapsed), shift });
      });
    };
    requestAnimationFrame(inspect);
  }));
  release();
  await checkLoading(/加载路线 · 0\/6/);
  const save = panel.getByRole("button", {name:"保存到我的路线"});
  const top = (await save.boundingBox()).y;
  await page.locator('[data-drawn="1"]').waitFor();
  await checkLoading(/加载路线 · 1\/6/);
  assert((await poster.boundingBox()).width > (await panel.boundingBox()).width);
  assert.equal(await panel.getByText("6.0 公里").count(), 0);
  const total = panel.getByText("6.0 公里");
  await total.waitFor({timeout:6500});
  const { first, elapsed, shift } = await timing;
  await page.locator('[data-drawn="6"]').waitFor();
  assert.equal((await save.boundingBox()).y, top);
  assert.equal(shift, 0, "分享加载期间已有内容应保持原位");
  assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
  const refresh = async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await total.waitFor({state:"hidden"});
    await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  };
  await refresh();
  await total.waitFor();
  assert.equal(requests, 6);
  assert.equal(reads, 2);
  assert.equal(await page.getByText(/加载路线 ·/).count(), 0);
  offline = true;
  await refresh();
  await panel.getByText("读取分享失败，请重试").waitFor();
  offline = false;
  await panel.getByRole("button", {name:"重试"}).click();
  await total.waitFor();
  assert.equal(reads, 4);
  assert.equal(requests, 6);
  revoked = true;
  await refresh();
  await panel.getByText("分享路线不可用").waitFor();
  assert.equal(await panel.getByText("共 7 站").count(), 0);
  assert.equal(await panel.getByRole("button", {name:"重试"}).count(), 0);
  await panel.getByRole("button", {name:"返回地图"}).click();
  await page.waitForURL("http://localhost/");
  assert.equal(requests, 6);
  await page.emulateMedia({ reducedMotion:"reduce" });
  await page.unroute("**/api/shared-routes", preview);
  await page.unroute("**/api/amap/route?*", leg);
  console.log(width, "七点分享首段及全程毫秒", first, elapsed, "加载期间布局偏移", shift, "恢复新增算路 0，撤销清屏通过");
}

async function verifyStartPointMenu(page) {
  await page.locator(".address-row__more").first().click();
  const menu = page.locator(".route-point-menu");
  await menu.getByText("删除点位", {exact:true}).waitFor();
  assert.equal(await menu.getByRole("button").count(), 1, "起点菜单只保留删除点位");
  const remove = menu.getByRole("button");
  await expect(menu).toBeInViewport({ ratio: 1 });
  const layout = await remove.evaluate(item => {
    const trigger = document.querySelector('.address-row__more[aria-expanded="true"]').getBoundingClientRect();
    const panel = item.closest(".route-point-menu").getBoundingClientRect();
    const icon = item.querySelector("svg").getBoundingClientRect();
    const label = document.createRange();
    label.selectNodeContents(item.lastChild);
    const text = label.getBoundingClientRect();
    return {
      size: [panel.width, panel.height],
      rightOffset: panel.right - trigger.right,
      gap: text.left - icon.right,
      centerOffset: (text.right + icon.left - panel.right - panel.left) / 2,
      color: getComputedStyle(item).color,
    };
  });
  assert.deepEqual(layout.size, [116, 44]);
  assert(Math.abs(layout.rightOffset) < 1, "菜单右侧对齐更多按钮");
  assert(Math.abs(layout.gap - 8) < 0.5 && Math.abs(layout.centerOffset) < 0.5, "图文间距 8px，整组居中");
  assert.equal(layout.color, "rgb(61, 61, 61)");
  await remove.hover();
  await expect(remove).toHaveCSS("color", "rgb(180, 35, 24)");
  await expect(remove).toHaveCSS("background-color", "rgb(255, 243, 242)");
  await page.keyboard.press("Escape");
  await menu.waitFor({state:"hidden"});
}

async function verifyWaypointAxis(page) {
  const axis = await page.locator(".address-list__body").evaluate(list => {
    const points = [...list.querySelectorAll(".address-row__point")];
    const [start, end] = points.map(point => point.getBoundingClientRect());
    const line = list.querySelector(".leg-link__connector");
    const bounds = line.getBoundingClientRect();
    const center = rect => rect.left + rect.width / 2;
    return {
      gaps: [bounds.top - start.bottom, end.top - bounds.bottom],
      aligned: [start, end].every(point => Math.abs(center(point) - center(bounds)) < 0.5),
      colors: points.map(point => getComputedStyle(point).backgroundColor),
      gradient: getComputedStyle(line).backgroundImage,
      radius: parseFloat(getComputedStyle(line).borderRadius),
      width: bounds.width,
    };
  });
  assert(axis.aligned, "点位与路线轴应居中对齐");
  assert.deepEqual(axis.gaps, [4, 4]);
  assert.deepEqual(axis.colors, ["rgb(7, 239, 162)", "rgb(7, 239, 162)"]);
  assert.match(axis.gradient, /linear-gradient/);
  assert(axis.radius >= axis.width / 2, "路线轴两端应为圆角");
}

async function verifyStickySearch(page) {
  const body = page.locator(".workspace-task-sheet__body");
  // 按实际坐标点击，避免定位器自动滚动而错过点位盖住搜索栏的情况。
  for (const name of ["登录账号", "打开全局搜索"]) {
    const offset = await body.evaluate(el => {
      const row = el.querySelector(".address-row");
      el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top + 12;
      return el.scrollTop;
    });
    assert(offset > 0);
    const target = page.getByRole("button", {name, exact:true});
    const {x,y} = await target.evaluate(button => {
      const box = button.getBoundingClientRect();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      const row = document.querySelector(".address-row").getBoundingClientRect();
      if (y < row.top || y > row.bottom) throw new Error(`吸顶栏点击位置 ${y} 未落在地址行 ${row.top}–${row.bottom}`);
      if (!button.contains(document.elementFromPoint(x,y))) throw new Error("地址行拦截了吸顶栏点击");
      return {x,y};
    });
    await page.mouse.click(x,y);
    const login = name === "登录账号";
    await (login ? page.getByRole("dialog", {name:"登录 Roadbook"}) : page.getByRole("searchbox")).waitFor();
    await page.getByRole("button", {name:login ? "关闭登录" : "返回上级", exact:true}).click();
    await target.waitFor();
    await page.locator('.workspace-task-sheet[data-page="planning"]').waitFor();
    await page.waitForFunction(top => Math.abs(document.querySelector(".workspace-task-sheet__body").scrollTop - top) < 2, offset);
  }
}

async function verifyTouchEditing(page) {
  const sheet = page.locator(".workspace-task-sheet");
  await sheet.locator(".workspace-task-sheet__handle").press("ArrowUp");
  // 切换偏好会滚动正文，展开后等滚动位置复位再读取触控坐标。
  await page.waitForFunction(() => document.querySelector(".workspace-task-sheet__body").scrollTop === 0);
  const rows = page.locator(".address-row__select");
  const first = await rows.first().boundingBox(), last = await rows.last().boundingBox();
  const session = await page.context().newCDPSession(page);
  const touch = (type, x, y) => session.send("Input.dispatchTouchEvent", {
    type, touchPoints: type === "touchEnd" ? [] : [{x, y}],
  });
  await touch("touchStart",first.x+70,first.y+24);
  await page.locator(".address-sequence.is-dragging").waitFor();
  await touch("touchMove",last.x+70,last.y+32);
  await page.waitForFunction(() => document.querySelector(".address-sequence.is-dragging")?.style.transform.includes("translate"));
  await touch("touchEnd");
  await rows.first().getByText("乙",{exact:true}).waitFor();
  assert.equal(await sheet.getAttribute("data-detent"), "expanded");
  await page.waitForFunction(() => !document.querySelector(".address-sequence[style*='translate']"));
  await touch("touchStart",first.x+130,first.y+24);
  await touch("touchMove",first.x+36,first.y+24);
  await touch("touchEnd");
  await page.getByRole("alertdialog").getByRole("button", {name:"取消"}).click();
  assert.equal(await rows.count(),2);
  await session.detach();
}

async function verifyMobileCatalog(page) {
  // 用独立模拟账号验证长目录，游客只保留之前规划的一条路线。
  const plans = Array.from({length: 12}, (_, i) => {
    const date = new Date();
    date.setDate(date.getDate() - Math.floor(i / 2));
    date.setHours(20 - i, 30, 0, 0);
    return {id: "catalog-" + i, name: i ? "模拟路线 " + i : "天府广场到成都大熊猫繁育研究基地的长路线名称",
      updatedAt: date.toISOString(), version: 1};
  });
  await page.route("**/api/auth/session", route => route.fulfill({json:{account:{id:"catalog",displayName:"测试"}}}));
  await page.route("**/api/route-plans?*", route => route.fulfill({json:{plans,before:null}}));
  await page.goto("http://localhost/");
  const sheet = page.locator('.workspace-task-sheet[data-page="catalog"]');
  const rows = sheet.locator(".plan-row");
  await sheet.locator(".workspace-task-sheet__navigation .plan-selector__count").filter({hasText: /^13$/}).waitFor();
  const create = page.getByRole("button", {name: "新建规划", exact: true});
  const handle = sheet.locator(".workspace-task-sheet__handle");
  assert.equal(await rows.count(), 13);
  assert.equal(await create.count(), 1);
  for (const width of [320, 760, 440]) {
    await page.setViewportSize({width, height: 844});
    const title = await sheet.locator("h1").boundingBox();
    const action = await create.boundingBox();
    const search = await sheet.locator(".global-search__toolbar").boundingBox();
    const first = await rows.first().boundingBox();
    assert(title && action && search && first);
    assert(title.x + title.width <= action.x && Math.abs(title.y + title.height / 2 - action.y - action.height / 2) < 1);
    assert(action.height >= 44 && action.y + action.height <= search.y && action.x + action.width <= width - 10);
    assert(first.y - search.y - search.height < 50, "搜索后不应有空操作行");
    assert(await sheet.locator(".workspace-task-sheet__body").evaluate(node => node.scrollWidth === node.clientWidth));
  }
  await handle.press("ArrowDown");
  assert.equal(await sheet.getAttribute("data-detent"), "compact");
  assert(!await create.isVisible());
  await handle.press("ArrowUp");
  await handle.press("ArrowUp");
  assert.equal(await sheet.getAttribute("data-detent"), "expanded");
  await rows.last().scrollIntoViewIfNeeded();
  await sheet.locator(".workspace-task-sheet__body").evaluate(node => { node.scrollTop = 0; });
  const box = await rows.first().boundingBox();
  assert(box);
  const x = box.x + box.width - 24, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 100, y, {steps: 8});
  await page.mouse.up();
  await page.getByRole("alertdialog").getByRole("button", {name:"取消"}).click();
  assert.equal(await rows.count(), 13);
  await create.click();
  await page.getByText("搜索地点选择起点", {exact:true}).waitFor();
  await page.getByRole("button", {name:"返回上一级"}).click();
  await rows.first().waitFor();
  assert.equal(await rows.count(), 13);

  // 使用独立的模拟定位结果，不申请设备权限。
  await page.goto("http://localhost/?testOrigin=precise");
  await create.click();
  await page.getByText("从天府广场出发", {exact:true}).waitFor();
  await page.getByText("搜索地点选择终点", {exact:true}).waitFor();
  await page.getByRole("button", {name:"更换起点"}).click();
  await page.getByRole("searchbox").fill("甲");
  await page.locator(".search-place-result").first().click();
  await page.locator(".workspace-confirm-place").click();
  await page.getByRole("button", {name:"甲的更多操作"}).waitFor();
  assert.equal(await page.locator(".address-row").count(),1);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("roadbook.route-plan-catalog.v1")).length), 1);
}

async function mobilePanelStyle(page) {
  const panel = page.locator(".workspace-task-sheet");
  await panel.locator(".workspace-task-sheet__navigation h1").waitFor();
  // 搜索收起时 React 会复用工具栏节点，等高度、颜色过渡结束后比较最终布局。
  await panel.locator(".global-search__toolbar").evaluate(async bar => {
    await Promise.allSettled(bar.getAnimations({subtree:true})
      .filter(animation => animation instanceof CSSTransition).map(animation => animation.finished));
  });
  return panel.evaluate(sheet => {
    const title = getComputedStyle(sheet.querySelector("h1"));
    const bar = sheet.querySelector(".global-search__toolbar");
    const input = getComputedStyle(bar.querySelector(".global-search__trigger span"));
    const account = bar.querySelector("button[aria-label='登录账号']");
    return {
      surface: getComputedStyle(sheet, "::before").backgroundImage,
      title: [title.fontSize, title.fontWeight, title.lineHeight],
      bar: [bar.offsetHeight, getComputedStyle(bar).backgroundColor, getComputedStyle(bar).boxShadow],
      input: [input.fontSize, input.fontWeight, input.color],
      account: [account.offsetWidth, account.offsetHeight],
    };
  });
}
