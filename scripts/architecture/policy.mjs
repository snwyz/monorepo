import { posix } from "node:path";

export const budgets = {
  "AGENTS.md": 1024,
  "AI.md": 1024,
  "apps/roadbook-web/AGENTS.md": 2048,
};

// 根文件只允许链接到这些分流入口，不能直接挂载专项规范或历史记录。
const routes = new Map([
  ["AGENTS.md", ["growthX/AI.md", "AI.md"]],
  [
    "AI.md",
    [
      "growthX/AI.md",
      "docs/产品决策/Roadbook/需求与验证.md",
      "docs/Roadbook.md",
      "apps/roadbook-web/AGENTS.md",
      "apps/backend/docs/README.md",
    ],
  ],
]);

export function checkRouting(file, text) {
  const allowed = routes.get(file);
  if (!allowed) return [];
  const errors = [];
  const stop = /独立研究[^。\n]{0,24}(?:停止读取|不读取项目|无需进入项目)/;
  if (!stop.test(text))
    errors.push(file + " 须明确独立研究不读取项目文件");
  if (
    /(?:新会话|新对话|启动时|每次会话|默认|无条件|一律|独立研究也).{0,16}(?:先读|必读|读取|加载|打开|预读)|`required`/i.test(
      text,
    )
  )
    errors.push(file + " 不得要求会话默认读取其他文档");
  if (
    /分库分表|建表规范|领域模型|Prisma|\b(?:LCP|CLS|DDD)\b|地图(?:组件|适配|规范)|验证文档|验证记录|组件规范/i.test(
      text,
    )
  )
    errors.push(file + " 请把工程细则或验证记录移至对应专项文档");

  const seen = new Set();
  for (const match of text.matchAll(/\[[^\]\n]*\]\(([^)\n]*)\)/g)) {
    const target = match[1];
    if (!allowed.includes(target))
      errors.push(file + " 不允许直连 " + target);
    if (!/`on-demand`[ \t]+$/.test(text.slice(0, match.index)))
      errors.push(file + " 链接须显式标记 on-demand " + target);
    seen.add(target);
  }
  for (const target of allowed)
    if (!seen.has(target)) errors.push(file + " 缺少分流入口 " + target);
  return errors;
}

export function checkDocument(file, text, paths) {
  const errors = checkRouting(file, text);
  const bytes = Buffer.byteLength(text);
  if (file in budgets && (!text.trim() || bytes > budgets[file]))
    errors.push(
      `${file} 为 ${bytes} 字节，须非空且不超过 ${budgets[file]} 字节`,
    );
  // 仅校验正文的行内链接，避免把示例代码当成文档依赖。
  const body = text.replace(
    /^ {0,3}(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm,
    "",
  );
  for (const [, href] of body.matchAll(/\]\(([^)\n]+)\)/g)) {
    if (/^(?:[a-z][a-z0-9+.-]*:|#|\/)/i.test(href)) continue;
    const location = href.replace(/^<|>$/g, "").split(/[?#]/)[0];
    let target;
    try {
      target = posix
        .join(posix.dirname(file), decodeURI(location))
        .replace(/\/$/, "");
    } catch {
      errors.push(file + " 的链接编码无效 " + href);
      continue;
    }
    if (!paths.has(target)) errors.push(file + " 引用不存在的文件 " + target);
  }
  return errors;
}

export function checkDependencies(manifest) {
  const forbidden = "@roadbook/route-agent";
  const errors = [];
  for (const field of [
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
    "devDependencies",
  ]) {
    for (const [name, value] of Object.entries(manifest[field] ?? {})) {
      if (
        name === forbidden ||
        /^(?:npm|workspace):@roadbook\/route-agent(?:@|$)/.test(value) ||
        /(?:^|\/)route-agent\/?$/.test(value)
      )
        errors.push(`route-import 的 ${field} 不能反向依赖 ${forbidden}`);
    }
  }
  return errors;
}

export function checkMap(map, taro) {
  const options = map.compilerOptions ?? {};
  const target = options.target ?? taro.compilerOptions?.target;
  const libs = options.lib?.map((name) => name.toLowerCase()).sort();
  const errors = [];
  if (
    map.extends !== "@roadbook/config/tsconfig.taro.json" ||
    !/^es(?:3|5|6|201[5-9])$/i.test(target) ||
    libs?.join(",") !== "dom,es2019"
  )
    errors.push("地图包须保持 ES2019 和 DOM 类型库，编译目标不得高于 ES2019。");
  return errors;
}
