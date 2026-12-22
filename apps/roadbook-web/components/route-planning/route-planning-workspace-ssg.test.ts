import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { RoutePlanningWorkspace } from "./route-planning-workspace";

it("无浏览器环境也能输出搜索、地图工具和目录，首屏不请求业务数据", () => {
  const request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("预渲染不应请求网络"));
  try {
    const html = renderToString(createElement(RoutePlanningWorkspace));
    expect(request).not.toHaveBeenCalled();
    expect(html).toContain("搜索地点或路线");
    expect(html).toContain('aria-label="地图工具"');
    expect(html).toContain('title="切换地图"');
    expect(html).toContain('aria-label="定位到当前位置"');
    expect(html).toContain("我的路线");
    expect(html).toContain("新建规划");
    expect(html.match(/正在读取路线…/g)).toHaveLength(1);
    expect(html).not.toMatch(/正在检查会话|plan-date-group|plan-selector__count|还没有路线方案/);
  } finally {
    request.mockRestore();
  }
});

it("分享入口首帧显示光轨，不显示私人目录或文字白卡", () => {
  const html = renderToString(createElement(RoutePlanningWorkspace, { initialShare: true }));
  expect(html).toContain("/shared-route-mobius.webp");
  expect(html).toContain('aria-label="返回地图"');
  expect(html).toContain('aria-label="定位到当前位置"');
  expect(html).not.toMatch(/map-provider-switch|map-controls__divider/);
  expect(html).toContain("正在加载路线…");
  expect(html).not.toMatch(/我的路线|新建规划|分享路线不可用/);
});
