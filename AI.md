# Roadbook 任务入口

## 产品第一原则

**和全球用户一起构建最伟大的自驾路线，记录美好旅行。**

所有产品设计与评审都以此为准。每项取舍都要能说明，它如何帮助旅行者发现、规划、记录、分享或改进一条路线。

## 工作入口

遵循[仓库约定](AGENTS.md)。只进入任务涉及的领域。

- [Web](apps/roadbook-web/AGENTS.md) 负责交互和同源转发，身份权威归 [backend](apps/backend/docs/README.md)。部署按[交付方案](apps/backend/docs/Vercel与上海服务器部署及切换方案.md)核对环境和回退条件。
- 笔记导入按[来源与候选](packages/route-import/README.md)、[模型执行](packages/route-agent/README.md)分工。小程序仅在明确要求时处理。
- 先验证最小相关包，再验证受影响应用。工程边界执行 `rtk pnpm lint:architecture`。地图包改动先构建该包。
