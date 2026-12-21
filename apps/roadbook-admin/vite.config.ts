import { defineConfig } from "vite";
export default defineConfig({
  envDir: false,
  publicDir: false,
  build: { target: "es2022", modulePreload: { polyfill: false } },
});
