import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { cloudClient, type Saved } from "@/infrastructure/route-plan/cloud-routes";
import { VersionActions } from "./version-actions";

const saved = { id: "plan", version: 3, content: { controlPoints: [{}, {}] } } as unknown as Saved;
const run = (task: () => Promise<void>) => task();
it("创建固定版本的仅查看链接，取消后清除令牌", async () => {
  const api = cloudClient("user",null);
  const links = vi.spyOn(api,"links").mockResolvedValue({shares:[],before:null});
  const share = vi.spyOn(api,"share").mockResolvedValue({id:"plan",version:3,shareId:"s",token:"a".repeat(64)});
  const revoke = vi.spyOn(api,"revoke").mockResolvedValue({id:"plan",version:3});
  render(<VersionActions page="share" saved={saved} api={api} onOpen={vi.fn()} run={run} />);
  links.mockResolvedValue({shares:[{ id:"s",version:3,allowFork:false,createdAt:"2026-12-17" }],before:null});
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByText("生成分享链接"));
  expect(await screen.findByLabelText("分享链接")).toHaveValue(location.origin + "/?r=" + "a".repeat(64));
  expect(share).toHaveBeenCalledWith("plan",3,false);
  links.mockResolvedValue({shares:[],before:null});
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  fireEvent.click(await screen.findByText("取消分享"));
  expect(revoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("取消分享"));
  confirm.mockRestore();
  expect(await screen.findByText("已取消分享")).toBeInTheDocument();
  expect(revoke).toHaveBeenCalledWith("s");
  expect(screen.queryByLabelText("分享链接")).toBeNull();
});
