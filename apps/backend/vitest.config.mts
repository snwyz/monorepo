import { defineConfig } from "vitest/config";
export default defineConfig({
  envDir: false, // 测试只使用显式合成配置，不自动加载环境文件。
  test: { environment: "node", include: ["src/**/*.test.ts"], fileParallelism: false, testTimeout: 15_000, hookTimeout: 15_000 },
});
