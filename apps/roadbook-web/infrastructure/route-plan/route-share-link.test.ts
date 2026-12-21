import { expect, it } from "vitest";
import { routeShareLink, routeWorkspaceEntry } from "./route-share-link";

const origin = "https://qqmap.app";
const code = "aB_0-zXY1234567890cdeQ";

it("分享地址为 42 个字符，短码区分大小写，分享页忽略私人路线参数", () => {
  for (const last of "AQgw") {
    const token = code.slice(0, -1) + last;
    const link = routeShareLink(origin, token);
    expect(link).toBe(origin + "/s/" + token);
    expect(link).toHaveLength(42);
    expect(routeWorkspaceEntry(new URL(link + "?plan=private"))).toEqual({ token, initialPlanId: null });
  }
  expect(routeWorkspaceEntry(new URL("/?plan=mine", origin))).toEqual({ token: null, initialPlanId: "mine" });
});

it("无效短码和旧链接不展示私人路线，不生成可复制地址", () => {
  const denied = { token: "", initialPlanId: null };
  for (const invalid of ["a".repeat(64), code.slice(1), code + "=", code.slice(0, -1) + "B", code + "/other"]) {
    expect(() => routeShareLink(origin, invalid)).toThrow();
    expect(routeWorkspaceEntry(new URL("/s/" + invalid + "?plan=mine", origin))).toEqual(denied);
  }
  expect(routeWorkspaceEntry(new URL("/?r=" + "a".repeat(64) + "&plan=mine", origin))).toEqual(denied);
});
