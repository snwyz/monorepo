import { describe, expect, it } from "vitest";
import { suggestEmailAddresses } from "./email-suggestions";

describe("邮箱地址联想", () => {
  it("保留前缀并优先显示 Gmail、QQ、163 和 Outlook", () => {
    expect(suggestEmailAddresses("absc").slice(0, 4)).toEqual([
      "absc@gmail.com", "absc@qq.com", "absc@163.com", "absc@outlook.com",
    ]);
    expect(suggestEmailAddresses("absc@")).toEqual(suggestEmailAddresses("absc"));
  });

  it("保留大小写、点与加号，域名匹配忽略大小写", () => {
    expect(suggestEmailAddresses("A.b+road@Gm")).toEqual(["A.b+road@gmail.com"]);
    expect(suggestEmailAddresses("a@1")).toEqual(["a@163.com", "a@126.com"]);
  });

  it("已完整的邮箱、自定义域名与无效前缀不弹出", () => {
    for (const value of ["", " ", "a@QQ.COM", "a@roadbook.dev", "a@@g", "@g", "a b", "a..b", "a.", "a".repeat(65)]) {
      expect(suggestEmailAddresses(value)).toEqual([]);
    }
  });
});
