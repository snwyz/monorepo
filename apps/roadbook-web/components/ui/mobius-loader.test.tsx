import { act, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { AppToaster } from "./app-toaster";
import { MobiusLoader } from "./mobius-loader";
import { Spinner } from "./spinner";
import { appToast } from "./toast-store";

it("三档尺寸和旧 Spinner 入口共用装饰性莫比乌斯环", () => {
  const { container } = render(<>
    <MobiusLoader size="sm" />
    <Spinner />
    <MobiusLoader size="lg" />
  </>);
  const rings = Array.from(container.querySelectorAll('svg[data-slot="spinner"]'));
  expect(rings.map(ring => ring.getAttribute("data-size"))).toEqual(["sm", "md", "lg"]);
  for (const ring of rings) {
    expect(ring).toHaveAttribute("aria-hidden", "true");
    expect(ring.querySelectorAll("path")).toHaveLength(2);
  }
});

it("通知处理中显示中号环，同一通知完成后换回成功图标", () => {
  const id = appToast.loading("正在处理");
  const { container } = render(<AppToaster />);
  try {
    expect(screen.getByText("正在处理")).toBeInTheDocument();
    expect(container.querySelector('[data-slot="spinner"]')).toHaveAttribute("data-size", "md");
    act(() => { appToast.success("已完成", { id }); });
    expect(screen.getByText("已完成")).toBeInTheDocument();
    expect(container.querySelector('[data-slot="spinner"]')).toBeNull();
  } finally {
    act(() => { appToast.dismiss(id); });
  }
});
