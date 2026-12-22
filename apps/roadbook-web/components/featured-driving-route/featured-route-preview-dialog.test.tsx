import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { StaticFeaturedDrivingRouteRepository } from "@/infrastructure/featured-driving-route/static-featured-driving-route-repository";
import { FeaturedRoutePreviewDialog } from "./featured-route-preview-dialog";

const route = new StaticFeaturedDrivingRouteRepository().list()[0];

it.each(["关闭按钮", "遮罩", "Escape", "卸载"])("%s 终止热门路线加载，忽略晚到的错误", async (exit) => {
  const pending = Promise.withResolvers<void>();
  const onLoad = vi.fn<(signal: AbortSignal) => Promise<void>>(() => pending.promise);
  const onClose = vi.fn();
  const view = render(<FeaturedRoutePreviewDialog route={route} onClose={onClose} onLoad={onLoad} />);
  const submit = screen.getByRole("button", { name: "在地图中查看" });
  fireEvent.click(submit);
  expect(submit).toBeDisabled();
  if (exit === "卸载") view.unmount();
  else if (exit === "Escape") fireEvent.keyDown(document, { key: "Escape" });
  else fireEvent.click(screen.getByRole("button", { name: exit === "遮罩" ? "关闭热门路线预览" : "关闭路线预览" }));
  expect(onClose).toHaveBeenCalledTimes(exit === "卸载" ? 0 : 1);
  expect(onLoad.mock.calls[0][0]?.aborted).toBe(true);
  await act(async () => { pending.reject(new Error("旧请求失败")); });
  expect(screen.queryByRole("alert")).toBeNull();
});

it("取消后立即重开会发起新请求，迟到的响应不能写入缓存", async () => {
  const repository = new StaticFeaturedDrivingRouteRepository();
  const first = Promise.withResolvers<Response>();
  const request = vi.spyOn(globalThis, "fetch")
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  try {
    const controller = new AbortController();
    const old = repository.loadById(route.id, controller.signal);
    expect(request.mock.calls[0][1]?.signal).toBe(controller.signal);
    controller.abort();
    const next = repository.loadById(route.id, new AbortController().signal);
    first.resolve(Response.json({}));
    await expect(old).rejects.toMatchObject({ name: "AbortError" });
    await expect(next).rejects.toThrow("热门路线数据加载失败");
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    request.mockRestore();
  }
});
