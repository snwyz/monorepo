# Roadbook 项目文档入口

当前版本采用 2026-10-14 新基线：Next.js Web、独立 NestJS 后端、PostgreSQL 和 Redis。小程序及旧后端接口已废除，不再沿用 Demo 模型、seed 或历史迁移链。

- [项目 AI 上下文](../AI.md)
- [Web 工作入口](../apps/roadbook-web/AGENTS.md)
- [后端设计入口](../apps/backend/docs/README.md)
- [后端本地启动与空库初始化](../apps/backend/dev-infrastructure/README.md)
- [当前数据库基线](../packages/db/prisma/baseline.sql)

本地基础设施唯一入口是根目录 `docker-compose.yml`，通过后端控制脚本启动。Web 界面和认证后端分别运行；真实服务配置显式注入后端环境。
