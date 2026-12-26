import { defineConfig } from "@tarojs/cli";
import { resolve } from "node:path";
import { UnifiedViteWeappTailwindcssPlugin } from "weapp-tailwindcss/vite";

export default defineConfig({
  projectName: "roadbook-mini-app",
  date: "2026-07-13",
  designWidth: 750,
  deviceRatio: { 640: 2.34 / 2, 750: 1, 828: 1.81 / 2 },
  sourceRoot: "src",
  outputRoot: "dist",
  framework: "react",
  compiler: {
    type: "vite",
    vitePlugins: [
      UnifiedViteWeappTailwindcssPlugin({
        cssOptions: {
          rem2rpx: true,
          injectAdditionalCssVarScope: true,
        },
        tailwindcssBasedir: resolve(__dirname, ".."),
      }),
    ],
  },
});
