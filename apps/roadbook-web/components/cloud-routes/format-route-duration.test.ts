import { expect, it } from "vitest";
import { formatRouteDuration } from "./format-route-duration";

it.each([
  [0, "0 分钟"],
  [45, "45 分钟"],
  [59.6, "1 小时"],
  [120, "2 小时"],
  [321, "5 小时 21 分钟"],
  [1501, "25 小时 1 分钟"],
] as const)("分享路线的 %s 分钟显示为 %s", (minutes, expected) => {
  expect(formatRouteDuration(minutes)).toBe(expected);
});
