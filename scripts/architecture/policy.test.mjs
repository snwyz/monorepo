import { test } from "node:test";
import assert from "node:assert/strict";
import {
  budgets,
  checkDependencies,
  checkDocument,
  checkMap,
} from "./policy.mjs";

test("入口按 UTF-8 字节计量，中文相对链接按入口位置解析", () => {
  const file = "apps/roadbook-web/AGENTS.md";
  const paths = new Set(["apps/roadbook-web/docs/产品 规范.md"]);
  const link = "[规范](docs/产品 规范.md#产品)";
  assert.deepEqual(checkDocument(file, link, paths), []);
  assert.equal(checkDocument(file, link, new Set()).length, 1);
  assert.equal(checkDocument(file, "界".repeat(1400), paths).length, 1);
  assert.deepEqual(checkDocument(file, "a".repeat(budgets[file]), paths), []);
  assert.equal(checkDocument(file, " ", paths).length, 1);
});

test("普通文档也检查相对路径，跳过代码示例和外部网址", () => {
  const paths = new Set(["docs/目录 A.md"]);
  const text =
    "~~~md\n[示例](缺失.md)\n~~~\n[外部](https://example.org/)\n[目录](目录%20A.md#标题)";
  assert.deepEqual(checkDocument("docs/说明.md", text, paths), []);
  assert.equal(checkDocument("docs/说明.md", text, new Set()).length, 1);
  assert.equal(
    checkDocument("docs/说明.md", "[错误](%ZZ.md)", paths).length,
    1,
  );
});

test("禁止解析包通过别名或可选依赖引入执行器", () => {
  assert.deepEqual(checkDependencies({}), []);
  for (const manifest of [
    { dependencies: { "@roadbook/route-agent": "workspace:*" } },
    { optionalDependencies: { agent: "workspace:@roadbook/route-agent@*" } },
    { devDependencies: { runner: "link:../route-agent" } },
  ])
    assert.equal(checkDependencies(manifest).length, 1);
});

test("类型库扩张和继承的编译目标升级均应失败", () => {
  const map = {
    extends: "@roadbook/config/tsconfig.taro.json",
    compilerOptions: { lib: ["ES2019", "DOM"] },
  };
  const taro = { compilerOptions: { target: "ES6" } };
  assert.deepEqual(checkMap(map, taro), []);
  assert.equal(
    checkMap(map, { compilerOptions: { target: "ESNext" } }).length,
    1,
  );
  map.compilerOptions.lib.push("ES2022.Array");
  assert.equal(checkMap(map, taro).length, 1);
});
