import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

// 复用已安装的 Web 测试工具，不引入或安装新的工具依赖。
const require = createRequire(
  new URL("../../apps/roadbook-web/package.json", import.meta.url),
);
export default {
  resolve: {
    alias: {
      "@roadbook/route-import": fileURLToPath(
        new URL("../route-import/src/index.ts", import.meta.url),
      ),
      vitest: fileURLToPath(
        new URL(
          "./dist/index.js",
          pathToFileURL(require.resolve("vitest/package.json")),
        ),
      ),
    },
  },
  test: {
    root: fileURLToPath(new URL("./", import.meta.url)),
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
};
