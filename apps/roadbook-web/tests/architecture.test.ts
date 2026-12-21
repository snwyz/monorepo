import { ESLint } from "eslint";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const web = new ESLint({ cwd: fileURLToPath(new URL("../", import.meta.url)) });
const parser = new ESLint({
  cwd: fileURLToPath(
    new URL("../../../packages/route-import/", import.meta.url),
  ),
});

async function violations(filePath: string, code: string) {
  const engine = filePath.startsWith("src/") ? parser : web;
  const [result] = await engine.lintText(code, { filePath });
  expect(result.fatalErrorCount).toBe(0);
  return result.messages.filter((m) => m.ruleId === "roadbook/boundaries");
}

describe("工程边界使用实际 ESLint 配置", () => {
  it.each([
    ["domain/order.ts", 'import React from "react"'],
    ["domain/order.ts", 'export * from "next/navigation"'],
    ["domain/order.ts", 'import { x } from "../infrastructure/service"'],
    ["domain/order.ts", 'import { x } from "@roadbook/map/web"'],
    ["app/page.tsx", 'window["TMap"].Map'],
    ["hooks/use-map.ts", "const { AMap: sdk } = window"],
    ["components/map.tsx", "TMap.Map"],
    ["components/card.tsx", "localStorage.getItem('key')"],
    ["components/card.tsx", 'globalThis["localStorage"]'],
    ["components/card.tsx", "const { env: config } = process"],
    ["components/card.tsx", 'process["env"].KEY'],
    [
      "components/ui/card.tsx",
      'export * from "../../domain/route-planning/model"',
    ],
    ["components/ui/card.tsx", 'import("@/application/route-plan/session")'],
    [
      "src/domain/order.ts",
      'import type { A } from "@roadbook/route-agent/server"',
    ],
    ["src/domain/order.ts", 'require("../../../route-agent/src/index")'],
  ])("阻止 %s 中的 %s", async (file, code) => {
    expect(await violations(file, code)).toHaveLength(1);
  });

  it.each([
    [
      "domain/order.ts",
      'import type { RouteTravelMode } from "@roadbook/map/web"',
    ],
    [
      "domain/order.ts",
      'import { type RouteTravelMode } from "@roadbook/map/web"',
    ],
    ["components/card.tsx", "// window.TMap\nconst text = 'process.env'"],
    [
      "components/card.tsx",
      "function read(localStorage: string) { return localStorage }",
    ],
    ["app/page.tsx", "process.env.NEXT_PUBLIC_AMAP_KEY"],
    ["src/domain/order.ts", 'import { x } from "./model"'],
  ])("放行 %s 中的 %s", async (file, code) => {
    expect(await violations(file, code)).toEqual([]);
  });
});
