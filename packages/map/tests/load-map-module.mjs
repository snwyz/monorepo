import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const context = vm.createContext({ TextEncoder, setTimeout, clearTimeout });
const modules = new Map();
function load(path) {
  if (modules.has(path)) return modules.get(path).exports;
  const module = { exports: {} };
  modules.set(path, module);
  const source = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInContext(`(function(require,module,exports){${source}\n})`, context)(
    (specifier) => load(resolve(dirname(path), `${specifier}.ts`)), module, module.exports,
  );
  return module.exports;
}

export function loadMapModule(name) {
  return load(fileURLToPath(new URL(`../src/${name}.ts`, import.meta.url)));
}
