import { expect, test, type Page } from "@playwright/test";

// 允许本机使用已安装的 Chrome，不下载额外浏览器。
test.use({ ...(process.env.ROADBOOK_TEST_CHROME === "1" ? { channel: "chrome" } : {}), trace: "off", screenshot: "off" });

const email = "lin@example.com";
const password = "test-only-long-password";
const account = { id: "synthetic-user", displayName: "旅行者" };

// 仅在测试浏览器中接管网络，不加载外部地图、邮件或 Google。
async function openWorkspace(page: Page, googleClientId: string | null = null) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (googleClientId && url.href === "https://accounts.google.com/gsi/client") return route.fallback();
    if (url.origin !== "http://localhost:3000") return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (!url.pathname.startsWith("/api/auth/")) return route.fulfill({ status: 503, json: {} });
    const path = url.pathname.slice("/api/auth/".length);
    const json = (value: object, status = 200) => route.fulfill({ status, json: value });
    switch (path) {
      case "session": return json({ account: null });
      case "context": return json({ csrf: "csrf", nonce: "nonce", emailEnabled: true, googleClientId });
      case "email/code": return json({ challengeId: "test", expiresAt: Date.now() + 300000, resendAt: Date.now() + 60000, deliveryStatus: "sent" });
      case "password/login": return json({ error: "password-required", message: "请验证邮箱并确认密码。" }, 400);
      case "password/verify-reset": return json({ ticket: "reset" });
      case "password/reset": return json({ reset: true });
      case "password/register":
      case "email/verify": return json({ account });
      default: return json({}, 404);
    }
  });
  // 等待客户端挂载，避免点击服务端输出但尚未绑定事件的入口。
  const session = page.waitForResponse("**/api/auth/session");
  await page.goto("http://localhost:3000/", { waitUntil: "domcontentloaded" });
  await session;
}

async function openLogin(page: Page, googleClientId: string | null = null) {
  await openWorkspace(page, googleClientId);
  await page.getByRole("button", { name: "登录账号" }).click();
  const panel = page.getByRole("dialog", { name: "登录 Roadbook" });
  await expect(panel.getByRole("radio", { name: "验证码登录" })).toBeChecked();
  await panel.getByLabel("邮箱", { exact: true }).fill(email);
  return panel;
}

async function checkWidth(page: Page) {
  const metrics = await page.getByRole("dialog", { name: "登录 Roadbook" }).locator("section").first().evaluate(node => {
    const box = node.getBoundingClientRect();
    return { left: box.left, right: box.right - innerWidth, overflow: node.scrollWidth - node.clientWidth, bottom: box.bottom - innerHeight };
  });
  expect(metrics.left).toBeGreaterThanOrEqual(-1);
  expect(metrics.right).toBeLessThanOrEqual(1);
  expect(metrics.overflow).toBeLessThanOrEqual(1);
  expect(metrics.bottom).toBeLessThanOrEqual(1);
}

test("桌面登录对话框在视口居中，保留搜索并隔离背景交互", async ({ page, isMobile }) => {
  test.skip(isMobile);
  await openWorkspace(page);
  await page.getByRole("button", { name: "打开全局搜索" }).click();
  const search = page.locator('input[type="search"]');
  await search.fill("成都");
  const entry = page.locator('button[aria-label="登录账号"]:visible');
  const before = await entry.boundingBox();
  await entry.click();
  const dialog = page.getByRole("dialog", { name: "登录 Roadbook" });
  await expect(dialog.getByLabel("邮箱", { exact: true })).toBeFocused();
  await expect(search).toBeVisible();
  expect(await entry.boundingBox()).toEqual(before);
  expect(await dialog.evaluate(node => node.matches(":modal"))).toBe(true);
  await search.evaluate(node => node.focus());
  await expect(search).not.toBeFocused();

  for (const size of [{ width: 1280, height: 800 }, { width: 900, height: 410 }]) {
    await page.setViewportSize(size);
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(Math.abs(box!.x * 2 + box!.width - size.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(box!.y * 2 + box!.height - size.height)).toBeLessThanOrEqual(2);
    expect(box!.height).toBeLessThanOrEqual(size.height - 32);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(search).toHaveValue("成都");
  await expect(entry).toBeFocused();
  await entry.click();
  await dialog.getByRole("button", { name: "关闭登录" }).click();
  await expect(entry).toBeFocused();
  await expect(search).toHaveValue("成都");
});

test("登录跨越桌面与底部面板断点时保留表单，返回只关登录", async ({ page, isMobile }) => {
  test.skip(isMobile);
  const dialog = await openLogin(page);
  await page.setViewportSize({ width: 760, height: 820 });
  await expect(page.locator('.workspace-task-sheet[data-page="login"]')).toBeVisible();
  await expect(page.locator("dialog:modal")).toHaveCount(0);
  await expect(dialog.getByLabel("邮箱", { exact: true })).toHaveValue(email);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator("dialog:modal")).toHaveCount(1);
  await expect(dialog.getByLabel("邮箱", { exact: true })).toHaveValue(email);
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "登录账号" })).toBeVisible();
});

test("手机登录共用单层面板，表单决定高度，下拉恢复搜索", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await page.setViewportSize({width: 440, height: 960});
  await openWorkspace(page);
  const sheet = page.locator(".workspace-task-sheet");
  const entry = page.getByRole("button", {name: "登录账号"});
  const dialog = page.getByRole("dialog", {name: "登录 Roadbook"});
  await expect(sheet).toHaveAttribute("data-detent", "medium");
  await entry.click();
  await expect(dialog.getByRole("heading", {name:"登录"})).toBeVisible();
  await expect(sheet).toHaveAttribute("data-detent", "content");
  await expect(sheet.getByRole("button", {name:"返回原面板"})).toHaveCount(1);
  await expect(dialog.locator("[data-glass]")).toHaveCount(0);
  const measure = () => sheet.evaluate(node => {
    const form = node.querySelector("dialog section")!.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    return { top: box.top, height: box.height, blank: box.bottom - form.bottom, bottom: innerHeight - box.bottom };
  });
  const initial = await measure();
  expect(initial.top).toBeGreaterThan(300);
  expect(initial.bottom).toBeCloseTo(12, 0);
  expect(initial.blank).toBeLessThanOrEqual(20);
  await dialog.getByRole("radio", {name:"密码登录"}).check();
  await dialog.getByText("忘记密码？").click();
  await expect(dialog.getByRole("heading", {name:"忘记密码"})).toBeVisible();
  await expect.poll(async () => (await measure()).height).toBeLessThan(initial.height);
  expect((await measure()).blank).toBeLessThanOrEqual(20);
  await dialog.getByRole("button", {name:"关闭登录"}).click();
  await expect(sheet).toHaveAttribute("data-detent", "medium");
  await expect(entry).toBeFocused();

  await page.getByRole("button", {name: "打开全局搜索"}).click();
  const search = page.getByRole("searchbox");
  await search.fill("成都");
  await entry.click();
  await expect(dialog.getByRole("heading", {name:"登录"})).toBeVisible();
  const handle = await sheet.getByRole("button", {name:"返回原面板"}).boundingBox();
  expect(handle).not.toBeNull();
  const x = handle!.x + handle!.width / 2;
  await page.mouse.move(x, handle!.y + 12);
  await page.mouse.down();
  await page.mouse.move(x, handle!.y + 120, {steps: 8});
  await page.mouse.up();
  await expect(dialog).toHaveCount(0);
  await expect(search).toHaveValue("成都");
  await expect(sheet).toHaveAttribute("data-detent", "expanded");
  await page.getByRole("button", {name:"返回上级"}).click();
  await expect(sheet).toHaveAttribute("data-detent", "medium");
});

test("手机登录模拟软键盘缩小可视区，当前输入框始终可见", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  const dialog = await openLogin(page);
  const field = dialog.getByLabel("邮箱验证码");
  await field.focus();
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", {configurable:true, value:280});
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect.poll(async () => dialog.evaluate(node => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(280);
  await expect.poll(async () => field.evaluate(node => {
    const box = node.getBoundingClientRect();
    const form = node.closest("section")!.getBoundingClientRect();
    return box.top >= form.top && box.bottom <= form.bottom;
  })).toBe(true);
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Reflect.deleteProperty(viewport, "height");
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect.poll(async () => dialog.evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThan(380);
  await expect(dialog.getByLabel("邮箱", {exact:true})).toHaveValue(email);
});

test("登录面板底部仅保留居中的 Google 图标，加载不移动表单", async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("https://accounts.google.com/gsi/client", async route => {
    await pending;
    await route.fulfill({ contentType: "application/javascript", body: `
      window.google = { accounts: { id: {
        initialize() {}, prompt() {}, cancel() {},
        renderButton(host, options) {
          const button = document.createElement("div");
          button.setAttribute("role", "button");
          button.ariaLabel = "使用 Google 登录";
          button.style.cssText = "display:flex;align-items:center;border:1px solid;border-radius:50%";
          button.style.width = options.type === "icon" ? "40px" : "300px";
          button.style.height = "40px";
          // 官方按钮通过图标容器的内边距留白，需覆盖页面全局样式对它的影响。
          const logo = document.createElement("div");
          logo.style.cssText = "width:18px;height:18px;padding:10px";
          logo.append(document.createElementNS("http://www.w3.org/2000/svg", "svg"));
          button.append(logo);
          host.append(button);
        }
      } } };
    ` });
  });
  const panel = await openLogin(page, "test-client");
  const submit = panel.getByRole("button", { name: "登录", exact: true });
  await expect(panel.getByText("继续你的旅程")).toHaveCount(0);
  await expect(panel.getByText("首次登录将自动创建账户")).toHaveCount(0);
  await expect(panel.getByRole("status", { name: "正在准备 Google 登录" })).toBeVisible();
  const before = await submit.boundingBox();
  const panelBefore = await panel.boundingBox();
  release();
  const icon = panel.getByRole("button", { name: "使用 Google 登录" });
  await expect(icon).toBeVisible();
  expect(await submit.boundingBox()).toEqual(before);
  expect(await panel.boundingBox()).toEqual(panelBefore);
  await expect(panel.getByText("Google", { exact: true })).toHaveCount(0);
  await expect(panel.getByText("登录与隐私说明")).toHaveCount(0);
  const elements = [submit, panel.getByText("其他登录方式"), icon];
  const boxes = await Promise.all(elements.map(element => element.evaluate(node => node.getBoundingClientRect().toJSON())));
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].top).toBeGreaterThanOrEqual(boxes[i - 1].bottom);
  const [primary, divider, circle] = boxes;
  expect(divider.top - primary.bottom).toBeCloseTo(16, 0);
  expect(circle.width).toBe(40);
  expect(circle.left + circle.width / 2).toBeCloseTo(primary.left + primary.width / 2, 0);
  const logo = await icon.locator("svg").evaluate(node => node.getBoundingClientRect().toJSON());
  expect(logo.width).toBe(18);
  expect(logo.height).toBe(18);
  expect(logo.left + logo.width / 2).toBeCloseTo(circle.left + circle.width / 2, 0);
  expect(logo.top + logo.height / 2).toBeCloseTo(circle.top + circle.height / 2, 0);
  await checkWidth(page);
});

test("切换密码登录时按邮箱有效性聚焦，编辑邮箱时保持焦点", async ({ page }) => {
  const panel = await openLogin(page);
  const address = panel.getByLabel("邮箱", { exact: true });
  const passwordMode = panel.getByRole("radio", { name: "密码登录" });
  const codeMode = panel.getByRole("radio", { name: "验证码登录" });
  for (const value of ["", "lin@example"]) {
    await address.fill(value);
    await passwordMode.check();
    await expect(address).toBeFocused();
    await expect(address).toHaveValue(value);
    await address.fill(email);
    await expect(address).toBeFocused();
    await codeMode.check();
  }
  await passwordMode.check();
  await expect(panel.getByLabel("密码", { exact: true })).toBeFocused();
});

test("默认验证码、切换密码、注册确认与登录后关闭", async ({ page }) => {
  const panel = await openLogin(page);
  await expect(panel.getByText("Google 登录暂未启用")).toBeVisible();
  await checkWidth(page);
  const before = await panel.getByLabel("邮箱", { exact: true }).boundingBox();
  await panel.getByRole("radio", { name: "密码登录" }).check();
  await expect(panel.getByText("首次注册需验证邮箱")).toBeVisible();
  await expect(panel.getByLabel("邮箱", { exact: true })).toHaveValue(email);
  expect(await panel.getByLabel("邮箱", { exact: true }).boundingBox()).toEqual(before);
  await panel.getByLabel("密码", { exact: true }).fill(password);
  await panel.getByRole("button", { name: "登录", exact: true }).click();
  await expect(panel.getByText("创建账户")).toBeVisible();
  await expect(panel.getByText("其他登录方式")).toHaveCount(0);
  await checkWidth(page);
  await panel.getByText("获取验证码").click();
  await panel.getByLabel("邮箱验证码").fill("123456");
  await panel.getByLabel("确认密码", { exact: true }).fill(password);
  await panel.getByText("注册并登录").click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("button", { name: "账号：旅行者" })).toBeVisible();
});

test("忘记密码三步，返回登录后保留邮箱并清空密码", async ({ page }) => {
  const panel = await openLogin(page);
  await panel.getByRole("radio", { name: "密码登录" }).check();
  await panel.getByText("忘记密码？").click();
  await checkWidth(page);
  await panel.getByRole("button", { name: "发送验证码" }).click();
  await panel.getByLabel("邮箱验证码").fill("386241");
  await checkWidth(page);
  await panel.getByText("下一步").click();
  await panel.getByLabel("新密码", { exact: true }).fill(password);
  await panel.getByLabel("确认新密码", { exact: true }).fill(password);
  await checkWidth(page);
  await panel.getByRole("button", { name: "重置密码" }).click();
  await expect(panel.getByText("密码已重置，请使用新密码登录。")).toBeVisible();
  await expect(panel.getByLabel("密码", { exact: true })).toHaveValue("");
  await expect(panel.getByLabel("邮箱", { exact: true })).toHaveValue(email);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "登录账号" })).toBeFocused();
});

test("窄屏和短视口可滚动，验证码面板无横向溢出", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 });
  const panel = await openLogin(page);
  await checkWidth(page);
  await panel.getByText("获取验证码").click();
  await panel.getByLabel("邮箱验证码").fill("386241");
  await page.setViewportSize({ width: 320, height: 340 });
  await checkWidth(page);
  await panel.getByRole("button", { name: "登录", exact: true }).click();
  await expect(panel).toHaveCount(0);
});

test("邮箱联想支持触屏、键盘、短视口与找回密码", async ({ page, isMobile }) => {
  const panel = await openLogin(page);
  const emailInput = panel.getByRole("combobox", { name: "邮箱" });
  const submit = panel.getByRole("button", { name: "登录", exact: true });
  const before = await submit.boundingBox();
  await emailInput.fill("absc");
  const list = panel.getByRole("listbox", { name: "邮箱建议" });
  await expect(list).toBeVisible();
  expect(await submit.boundingBox()).toEqual(before);
  await expect(list.getByRole("option").first()).toHaveAccessibleName("absc@gmail.com");
  await emailInput.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(panel).toBeVisible();
  await emailInput.press("ArrowDown");
  await emailInput.press("ArrowDown");
  await emailInput.press("Enter");
  await expect(emailInput).toHaveValue("absc@qq.com");
  await expect(panel.getByText("获取验证码")).toBeEnabled();
  await panel.getByRole("radio", { name: "密码登录" }).check();
  await panel.getByText("忘记密码？").click();
  await page.setViewportSize({ width: 320, height: 340 });
  await emailInput.fill("absc@");
  await expect(list).toBeInViewport({ ratio: 0.98 });
  await checkWidth(page);
  const longPrefix = "a".repeat(64);
  await emailInput.fill(longPrefix);
  await emailInput.press("ArrowUp");
  await expect(list.getByRole("option").last()).toBeInViewport({ ratio: 0.95 });
  await checkWidth(page);
  await emailInput.press("Enter");
  await expect(emailInput).toHaveValue(`${longPrefix}@yeah.net`);
  await emailInput.fill("absc@out");
  await expect(list.getByRole("option")).toHaveCount(1);
  const option = list.getByRole("option", { name: "absc@outlook.com" });
  if (isMobile) await option.tap();
  else await option.click();
  await expect(emailInput).toHaveValue("absc@outlook.com");
  await expect(list).toHaveCount(0);
});
