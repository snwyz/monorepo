import { posix } from "node:path";

export const budgets = {
  "AGENTS.md": 2048,
  "AI.md": 1024,
  "apps/roadbook-web/AGENTS.md": 4096,
};

export function checkDocument(file, text, paths) {
  const errors = [];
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
