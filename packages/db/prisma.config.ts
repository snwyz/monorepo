// 只描述当前模型；空库初始化统一执行 baseline.sql，不读取环境文件。
import { defineConfig } from "prisma/config";
export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: { url: process.env.AUTH_DATABASE_URL ?? "postgresql://unconfigured:unconfigured@127.0.0.1:1/unconfigured" },
});
