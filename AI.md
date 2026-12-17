# Roadbook AI 上下文入口

## 2026-12-17 云端路线已发布

- 生产数据库、后端和 Redis 容器上限合计 3 GiB。上海预发已改为[按需启动](apps/backend/deploy/预览环境执行单.md)，验证结束自动销毁三个服务及预发业务卷。保留共享网关及网络。

- [云端路线](https://qqmap.app/?cloud=1) 支持主动保存、编辑、软删除、历史恢复、固定版本分享和独立副本。本机规划页可主动保存到云端或分享，游客登录后仅续办本次请求。保留本机草稿，不批量导入或后台同步。保留身份六表，预览和生产均新增规划四表和平台幂等表，见[设计卡](apps/backend/docs/私人路线MVP数据库设计卡.md)。
- 保存有序控制点和规划设置。浏览器按工作区缓存，只有分享算路额外使用 Redis，固定有效期上限 30 分钟。过期后下次按需重算。见[本期说明](apps/roadbook-web/docs/迭代文档/2026-12-17-云端路线与分享.md)。
- 生产 Web 维持 iad1，预览为 sin1。两套后端重建均需带上服务器现有 compose.route-cache.yml 覆盖文件。[生产记录](apps/backend/deploy/production/README.md)和[预览记录](apps/backend/deploy/预览环境执行单.md)优先于下方旧时间点说明。

本仓库为 pnpm workspace 与 Turborepo 单体仓库，开发约束以根目录 `AGENTS.md` 为准。

- 开始 Web 需求、设计、实现、诊断或评审前，读取 `apps/roadbook-web/AGENTS.md`，再按其路由读取正式产品、UI、组件及相关迭代文档。
- 地图能力位于 `packages/map`；地图包运行库基线为 ES2019，业务组件通过领域接口调用地图能力。
- 路线来源解析与候选校验位于 `packages/route-import`；Agent 执行控制、提示词和模型适配器位于 `packages/route-agent`，后者单向依赖前者。接入与边界见两包中文 README。当前仅接入本地验证 API，正式导入、地图查询适配与保存未上线。
- 文档使用中文，前端按领域职责组织，保持单一职责；关注 LCP 与布局稳定性。2026-10-14 固定生产构建的桌面/手机尺寸核心路线样本 CLS 为 0，条件与未覆盖范围见 Web 布局偏移专项迭代记录；不等同于真机或全部场景通过。
- 默认使用 `/Users/code.yang/.codex/RTK.md` 中的命令代理规则，限制工具输出范围。
- 不访问忽略规则列出的环境文件、密钥、缓存和构建产物；不使用未经用户授权的技能、插件或额外本地目录。
- 按用户约定先只读预检、汇报影响与成本、确认后执行并独立验证；不擅自 push、部署、安装工具、删除数据或改写 Git 历史。

本文件仅提供入口，不替代正式规范，也不代表相关功能已经实施或获得额外执行授权。

## 当前身份与数据基线（2026-10-14）

- 登录权威实现位于 `apps/backend/src/modules/identity-access`；Web 仅呈现、请求与同源转发。
- 本地基础设施统一为根 Compose 的 `roadbook-local`；运行入口见 `apps/backend/dev-infrastructure/README.md`。
- 旧小程序后端与 Demo 模型已废除；数据库只从 `packages/db/prisma/baseline.sql` 初始化空库，没有旧数据迁移或 seed。
- 登录模拟页、二维码演示依赖、旧环境模板和旧迁移实施文档已删除；正式登录只消费后端结果。地图算路统一使用带 `mode` 的 `/api/amap/route` 与 `/api/tencent-map/route`。
- 小程序目录及其专用共享类型沿用用户“不处理小程序”的边界，不属于当前 Web/backend 运行基线。
- 四个指定旧 Roadbook 卷已按用户授权删除；新卷与其他项目禁止无授权清理。

## 当前部署方向（2026-10-24）

- 首期采用 Vercel Hobby Web 加上海独立 backend、PostgreSQL、Redis；Hobby 须符合个人非商业用途。服务落地、容量监测、切换与回退见 [部署专项方案](apps/backend/docs/Vercel与上海服务器部署及切换方案.md)。
- 已完成共享额度、熔断、聚合指标、Tesla 有界共享缓存、本机路线导出导入与生产交付脚本；隔离 Web 生产构建和桌面/手机尺寸备份流程通过；独立备份恢复演练和上海 Web 可信入口仍待实施。根 Compose 继续仅用于本机开发，不能直接充当生产配置。


## 上海预览实施（2026-10-25）

- 用户选择暂不购买域名，已授权内部部署、IP HTTPS 与自动续期。独立 backend、PostgreSQL/Redis、六表及最小运行权限已落地；IP证书和续期演练通过。生产站点、DNS未改，未 push。
- 真实地图、邮件、Google 等供应商保持关闭；供应商就绪503，因此综合容器健康仍为 unhealthy，不能宣称完整就绪。
- Vercel Preview 使用隔离源码和Node24构建。香港与新加坡此前到上海IP连接超时，18:09后的只读复验两地均已恢复，具体根因未确定。用户决定保留新加坡Preview；匿名认证、上下文Cookie往返、入口保护及供应商关闭模式的基础验收通过，真实业务与长期稳定性未验收。最新结果以 [预览环境执行单](apps/backend/deploy/预览环境执行单.md) 为准。
