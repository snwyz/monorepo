import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(
  new URL("../../../apps/roadbook-web/package.json", import.meta.url),
);
const { ESLint } = require("eslint");
const eslint = new ESLint({
  cwd: fileURLToPath(new URL("../", import.meta.url)),
});
const results = await eslint.lintFiles(["src/**/*.ts", "tests/**/*.ts"]);
const formatter = await eslint.loadFormatter("stylish");
const output = formatter.format(results);
if (output) process.stdout.write(output);
process.exitCode = results.some((result) => result.errorCount > 0) ? 1 : 0;
