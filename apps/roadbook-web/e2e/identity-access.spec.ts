import { expect, test, type Page } from "@playwright/test";

// 允许本机使用已安装的 Chrome，不下载额外浏览器。
test.use({ ...(process.env.ROADBOOK_TEST_CHROME === "1" ? { channel: "chrome" } : {}), trace: "off", screenshot: "off" });

const email = "lin@example.com";
const password = "test-only-long-password";
const account = { id: "synthetic-user", displayName: "旅行者" };

// 仅在测试浏览器中接管网络，不加载外部地图、邮件或 Google。
async function openLogin(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== "http://localhost:3000") return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (!url.pathname.startsWith("/api/auth/")) return route.fulfill({ status: 503, json: {} });
    const path = url.pathname.slice("/api/auth/".length);
    const json = (value: object, status = 200) => route.fulfill({ status, json: value });
    switch (path) {
      case "session": return json({ account: null });
      case "context": return json({ csrf: "csrf", nonce: "nonce", emailEnabled: true, googleClientId: null });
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
  await page.getByRole("button", { name: "登录账号" }).click();
  const panel = page.getByRole("dialog", { name: "登录 Roadbook" });
  await expect(panel.getByRole("radio", { name: "验证码登录" })).toBeChecked();
  await panel.getByLabel("邮箱", { exact: true }).fill(email);
  return panel;
}

async function checkWidth(page: Page) {
  const metrics = await page.locator("dialog[open] > section").evaluate(node => {
    const box = node.getBoundingClientRect();
    return { left: box.left, right: box.right - innerWidth, overflow: node.scrollWidth - node.clientWidth, bottom: box.bottom - innerHeight };
  });
  expect(metrics.left).toBeGreaterThanOrEqual(-1);
  expect(metrics.right).toBeLessThanOrEqual(1);
  expect(metrics.overflow).toBeLessThanOrEqual(1);
  expect(metrics.bottom).toBeLessThanOrEqual(1);
}

test("默认验证码、切换密码、注册确认与登录后关闭", async ({ page }) => {
  const panel = await openLogin(page);
  await checkWidth(page);
  const before = await panel.getByLabel("邮箱", { exact: true }).boundingBox();
  await panel.getByRole("radio", { name: "密码登录" }).check();
  await expect(panel.getByLabel("邮箱", { exact: true })).toHaveValue(email);
  expect(await panel.getByLabel("邮箱", { exact: true }).boundingBox()).toEqual(before);
  await panel.getByLabel("密码", { exact: true }).fill(password);
  await panel.getByRole("button", { name: "登录 / 注册" }).click();
  await expect(panel.getByText("创建账户")).toBeVisible();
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
  await panel.getByRole("button", { name: "登录 / 注册" }).click();
  await expect(panel).toHaveCount(0);
});

test("邮箱联想支持触屏、键盘、短视口与找回密码", async ({ page, isMobile }) => {
  const panel = await openLogin(page);
  const emailInput = panel.getByRole("combobox", { name: "邮箱" });
  const submit = panel.getByRole("button", { name: "登录 / 注册" });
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
