import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@roadbook/route-agent/server": fileURLToPath(
        new URL("../../packages/route-agent/src/server.ts", import.meta.url),
      ),
      "@roadbook/route-agent": fileURLToPath(
        new URL("../../packages/route-agent/src/index.ts", import.meta.url),
      ),
      "@roadbook/route-import/server": fileURLToPath(
        new URL("../../packages/route-import/src/server.ts", import.meta.url),
      ),
      "@roadbook/route-import": fileURLToPath(
        new URL("../../packages/route-import/src/index.ts", import.meta.url),
      ),
      "@": fileURLToPath(new URL("./", import.meta.url)),
    },
  },
  test: {
    exclude: [...configDefaults.exclude, "e2e/**", ".next*/**"],
    projects: [
      {
        test: {
          name: "unit",
          environment: "node",
          include: ["**/*.test.ts"],
        },
      },
      {
        test: {
          name: "react",
          environment: "jsdom",
          include: ["**/*.test.tsx"],
          setupFiles: ["./tests/setup-react.ts"],
        },
      },
    ],
  },
});
