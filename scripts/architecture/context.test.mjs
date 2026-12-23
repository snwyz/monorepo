import { test } from "node:test";
import assert from "node:assert/strict";
import { budgets, checkDocument, checkRouting } from "./policy.mjs";

const routes = ["growthX/AI.md", "AI.md"];
const root = [
  "独立研究不读取项目文件。",
  ...routes.map((target) => "- `on-demand` [入口](" + target + ")"),
].join("\n");

test("独立研究不触发默认读取，经营和项目可各自直达", () => {
  assert.deepEqual(checkDocument("AGENTS.md", root, new Set(routes)), []);
  for (const extra of [
    "新会话先读 AI.md",
    "新对话时默认先加载项目内的AI.md",
    "启动时读取全部规范",
    "`required` [经营](growthX/AI.md)",
    "`on-demand` [历史](docs/history.md)",
  ])
    assert.ok(checkRouting("AGENTS.md", root + "\n" + extra).length);
  for (const text of [
    root.replace("独立研究", "其他任务"),
    root.replace("不读取项目", "也要读取项目"),
    root.split("\n").slice(0, 2).join("\n"),
    root.replace("`on-demand` ", ""),
  ])
    assert.ok(checkRouting("AGENTS.md", text).length);
});

test("两份根文件各限 1024 字节，专项规则只能放在对应领域", () => {
  for (const file of ["AGENTS.md", "AI.md"]) {
    assert.equal(budgets[file], 1024);
    const terms = ["分库分表", "Prisma", "领域模型", "LCP", "CLS", "地图组件", "验证记录"];
    for (const term of terms) {
      const errors = checkRouting(file, root + "\n" + term);
      assert.ok(errors.some((message) => message.includes("专项文档")));
      assert.deepEqual(checkRouting("docs/Roadbook.md", term), []);
    }
  }
  const errors = checkDocument(
    "AGENTS.md",
    root + "界".repeat(342),
    new Set(routes),
  );
  assert.ok(errors.some((message) => message.includes("1024 字节")));
});
