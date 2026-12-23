import { execFileSync } from "node:child_process";
import { readFileSync, lstatSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import {
  budgets,
  checkDependencies,
  checkDocument,
  checkMap,
} from "./policy.mjs";

const cwd = fileURLToPath(new URL("../../", import.meta.url));
function files(...args) {
  return execFileSync("git", ["ls-files", "-z", ...args], {
    cwd,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean);
}

const paths = new Set(files("--cached", "--others", "--exclude-standard"));
for (const file of files("--deleted")) paths.delete(file);
for (const file of files("--cached", "--ignored", "--exclude-standard"))
  paths.delete(file);
const documents = [...paths].filter((file) => file.endsWith(".md"));
for (const file of paths) {
  const parent = posix.dirname(file);
  if (parent !== ".") paths.add(parent);
}

function read(file) {
  const location = join(cwd, file);
  if (!paths.has(file) || !lstatSync(location).isFile())
    throw new Error("非普通仓库文件或文件缺失 " + file);
  return readFileSync(location, "utf8");
}

const contextOnly = process.argv.includes("--context");
const contextFiles = new Set([
  ...Object.keys(budgets),
  "docs/Roadbook.md",
  "apps/roadbook-web/docs/协作.md",
  "apps/backend/docs/README.md",
]);
const selected = contextOnly
  ? documents.filter((file) => contextFiles.has(file))
  : documents;
let rootBytes = 0;
const errors = [...contextFiles]
  .filter((file) => !documents.includes(file))
  .map((file) => "缺少入口 " + file);
for (const file of selected) {
  const text = read(file);
  if (file === "AGENTS.md") rootBytes = Buffer.byteLength(text);
  errors.push(...checkDocument(file, text, paths));
}
if (!contextOnly) {
  const json = (file) => JSON.parse(read(file));
  errors.push(
    ...checkDependencies(json("packages/route-import/package.json")),
    ...checkMap(
      json("packages/map/tsconfig.json"),
      json("packages/config/tsconfig.taro.json"),
    ),
  );
}
console.log(
  "仓库根 AGENTS.md %d 字节，已检查 %d 份文档",
  rootBytes,
  selected.length,
);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
}
