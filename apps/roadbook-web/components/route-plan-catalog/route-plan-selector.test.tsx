// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { createRoutePlan, type RoutePlanSummary } from "@/domain/route-planning/model";
import { RoutePlanSelector } from "./route-plan-selector";

const plan = { ...createRoutePlan("planning"), name: "环线" };
const summary: RoutePlanSummary = {
  id: plan.id, name: plan.name, schemaVersion: 1, updatedAt: plan.updatedAt, controlPointCount: 0, loadable: true,
};
const props = {
  catalog: [summary], catalogReady: true, open: true, activePlan: null, onOpenChange: vi.fn(),
  onCreate: vi.fn(), onLoad: vi.fn(), onRename: vi.fn(), onDelete: vi.fn(),
  isAccountRoute: () => false, syncIssue: () => undefined,
};
const management = () => screen.queryByRole("button", { name: "管理已存路线" });

it("目录读取中和空目录复用同一组操作提示，不提前宣称路线为空", () => {
  const view = render(<RoutePlanSelector {...props} catalog={[]} catalogReady={false} />);
  const desktopHint = screen.getByText("从一个地点开始");
  const mobileHint = screen.getByText("搜索地点，或点击「新建规划」开始。");
  expect(screen.getByRole("status").textContent).toBe("正在读取路线…");
  expect(screen.queryByText(/还没有路线方案/)).toBeNull();
  view.rerender(<RoutePlanSelector {...props} catalog={[]} />);
  expect(screen.getByText("从一个地点开始")).toBe(desktopHint);
  expect(screen.getByText("搜索地点，或点击「新建规划」开始。")).toBe(mobileHint);
  expect(screen.queryByRole("status")).toBeNull();
  view.rerender(<RoutePlanSelector {...props} />);
  expect(desktopHint.isConnected).toBe(false);
  expect(mobileHint.isConnected).toBe(false);
});

it("空目录和未选中路线的目录均无备份、批量清除或空菜单", () => {
  const view = render(<RoutePlanSelector {...props} catalog={[]} />);
  expect(screen.getByText("从一个地点开始")).toBeTruthy();
  expect(screen.queryByText(/备份|清除本机草稿/)).toBeNull();
  expect(management()).toBeNull();
  view.rerender(<RoutePlanSelector {...props} />);
  expect(management()).toBeNull();
  expect(screen.getByRole("button", { name: "删除环线" })).toBeTruthy();
});

it("目录只在我的路线标题旁显示总数，日期分组前不留空操作行", () => {
  const { container } = render(<RoutePlanSelector {...props} />);
  expect(screen.queryByText("全部路线")).toBeNull();
  expect(screen.getByText("我的路线").parentElement?.textContent).toBe("我的路线1");
  expect(container.querySelectorAll(".plan-selector__count")).toHaveLength(1);
  expect(container.querySelector(".plan-selector__menu")?.firstElementChild?.classList.contains("plan-selector__list")).toBe(true);
  expect(screen.getByRole("heading", { level: 3 })).toBeTruthy();
});

it.each(["历史版本", "开启自动同步"])("活动路线仅展示重命名和可用的%s", label => {
  const action = vi.fn();
  const option = label === "历史版本" ? { onHistory: action } : { onSync: action };
  render(<RoutePlanSelector {...props} {...option} activePlan={plan} resumeLabel="返回当前规划" />);
  expect(screen.getByText("返回当前规划").parentElement?.contains(management())).toBe(true);
  expect(screen.queryByText("全部路线")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "管理已存路线" }));
  expect(screen.getAllByRole("menuitem").map(item => item.textContent?.trim())).toEqual(["重命名当前路线", label]);
  fireEvent.click(screen.getByRole("menuitem", { name: label }));
  expect(action).toHaveBeenCalledOnce();
  expect(screen.queryByRole("menu")).toBeNull();
});
