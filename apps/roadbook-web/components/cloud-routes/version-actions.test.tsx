import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { cloudClient, type Saved } from "@/infrastructure/route-plan/cloud-routes";
import { VersionActions } from "./version-actions";

const saved = { id: "plan", version: 3, content: { controlPoints: [{}, {}] } } as unknown as Saved;
const run = (task: () => Promise<void>) => task();
it("在历史中按需管理分享，撤销前确认，不生成新链接", async () => {
  const api = cloudClient("user",null);
  vi.spyOn(api,"history").mockResolvedValue({revisions:[],before:null});
  const links = vi.spyOn(api,"links").mockResolvedValueOnce({shares:[{id:"s",version:3,allowFork:true,createdAt:"2026-12-17"}],before:null})
    .mockResolvedValue({shares:[],before:null});
  const revoke = vi.spyOn(api,"revoke").mockResolvedValue({id:"plan",version:3});
  render(<VersionActions saved={saved} api={api} onOpen={vi.fn()} run={run} />);
  expect(links).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("管理分享链接"));
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  fireEvent.click(await screen.findByText("撤销链接"));
  expect(revoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("撤销链接"));
  confirm.mockRestore();
  expect(await screen.findByText("链接已撤销")).toBeInTheDocument();
  expect(revoke).toHaveBeenCalledWith("s");
  expect(screen.queryByText("撤销链接")).toBeNull();
});
