import { expect, test, type Route } from "@playwright/test";

test.use({ ...(process.env.ROADBOOK_TEST_CHROME === "1" ? { channel: "chrome" } : {}), trace: "off", screenshot: "off" });

test("普通规划逐段上图，完成前可取消", async ({ page, baseURL, isMobile }) => {
  const requests: Route[] = [];
  const origin = new URL(baseURL!);
  origin.hostname = "localhost";
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin.origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/auth/session") return route.fulfill({ json: { account: null } });
    if (url.pathname === "/api/amap/route") { requests.push(route); return; }
    return route.fulfill({ status: 503, json: {} });
  });
  await page.addInitScript(() => {
    const controlPoints = ["甲", "乙", "丙", "丁"].map((id, index) => ({
      id, name: id, address: "", latitude: 30, longitude: 104 + index,
    }));
    const plan = { id: "test", schemaVersion: 1, name: "分段预览", strategy: "highway",
      revision: 1, updatedAt: new Date().toISOString(), controlPoints };
    localStorage.setItem("roadbook.route-plan-catalog.v1", JSON.stringify([{ ...plan, controlPointCount: controlPoints.length }]));
    localStorage.setItem("roadbook.route-plan.v1.test", JSON.stringify(plan));

    // 只替换外部 SDK。由实际高德适配器创建、更新和移除折线。
    class Overlay {
      on() {}
      off() {}
      setMap() {}
    }
    class Polyline extends Overlay {
      node = document.createElement("i");
      constructor(options: { zIndex: number; path: number[][] }) {
        super();
        // 渐变色会切分为多条线，按每段唯一的外描边检查实际端点。
        if (options.zIndex === 40) {
          this.node.dataset.testid = "route-stroke";
          this.node.textContent = options.path.map(position => position[0]).join("-");
          this.node.hidden = true;
        }
      }
      setMap() { this.node.remove(); }
    }
    class Canvas {
      on(event: string, listener: () => void) { if (event === "complete") queueMicrotask(listener); }
      off() {}
      destroy() {}
      setStatus() {}
      setBounds() {}
      getZoom() { return 10; }
      getCenter() { return { getLng: () => 104, getLat: () => 30 }; }
      add(item: Overlay) { if (item instanceof Polyline) document.body.appendChild(item.node); }
    }
    Object.assign(window, { AMap: { Map: Canvas, Marker: Overlay, Pixel: Overlay, Bounds: Overlay, Polyline } });
  });
  await page.goto(origin.href, { waitUntil: "domcontentloaded" });
  const load = page.getByRole("button", { name: /^加载路线分段预览/ });
  await expect(load).toBeVisible({ timeout: 8000 });
  await load.click();
  const feedback = page.locator(".route-calculation-feedback");
  const strokes = page.getByTestId("route-stroke");
  await expect(feedback).toContainText("0/3");
  const initial = await feedback.boundingBox();
  for (let i = 0; i < 3; i++) {
    await expect.poll(() => requests.length).toBe(i + 1);
    if (isMobile && i === 2) {
      await feedback.getByRole("button", { name: "取消路线生成" }).click();
      await expect(feedback).toHaveCount(0);
      await expect(strokes).toHaveCount(0);
      return;
    }
    const polyline = `${104 + i},30;${105 + i},30`;
    await requests[i].fulfill({ json: { status: "1", route: { paths: [{ distance: 1000, duration: 60, steps: [{ polyline }] }] } } });
    await expect(strokes).toHaveText(["104-105", "105-106", "106-107"].slice(0, i + 1));
    if (i < 2) {
      await expect(feedback).toContainText(`${i + 1}/3`);
      expect((await feedback.boundingBox())?.width).toBe(initial?.width);
    }
  }
  await expect(feedback).toHaveCount(0);
});
