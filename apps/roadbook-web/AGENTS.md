# Roadbook Web

产品规划路线，不编排逐日行程。地图是共享工作区。首个有效路段才建档，默认单程，返程由用户主动开启。不静默跳过或重排控制点。

游客在当前浏览器仅保存 1 条路线，新路线首个有效路段写入成功后替换旧稿。登录后静默同步当前有效路线及后续编辑，不上传未打开的草稿。两端点击分享先打开卡片，点击「复制链接」才生成或复用链接，剪贴板写入成功才提示成功。持有效链接的游客可只读查看路线和路段，主动保存到自己的路线时才需登录。未分享的路线保持私密。删除需二次确认。

不自动恢复上次活动方案，不默认公开路线。热门专题本体只读。地图不得因定位或重算失败而消失，失败保留编辑。Web 账号投影不构成鉴权，认证接口只做受限转发。

## 按任务读相关章节

- 范围和验收看[产品基线](docs/refel/自驾环线路线规划工具_产品需求文档_V0.3.md)。涉及工作区、搜索、账号续办、建档、删除或分享，优先核对[统一工作区](docs/迭代文档/2026-12-18-统一地图工作区技术重构方案.md)和[用户故事](docs/需求文档/Roadbook用户故事与完整生命周期.md)。
- 布局、视觉、交互及无障碍看[UI 规范](docs/UI规范/UI设计规范.md)。组件、异步、地图及测试看[组件规范](docs/组件规范/组件设计与实现规范.md)。移动端保留单一任务面板，普通业务操作不改变面板高度。
- 专项入口有[登录](docs/需求文档/Google与邮箱验证码登录接入.md)、[地图适配](docs/迭代文档/2026-09-18-腾讯地图Web适配与路线规划体验迭代.md)、[海拔](docs/需求文档/路线海拔与持续坡段分析需求_V1.0.md)、[笔记导入](docs/迭代文档/2026-10-12-笔记链接路线导入验证.md)、[本机配置](README.md)。
- 用户当前要求优先。正式需求及其明确修订决定范围，源码和测试说明实际行为。发现冲突应指出并核实，不以历史迭代替代当前决策。

## 交付

- 不代用户授权定位。不得在客户端或日志泄漏服务凭据、完整路线或位置。新增供应商调用统一接入共享额度，重试逐次计费。
- 领域与流程用 Vitest，组件及 Hook 用 Testing Library，关键浏览器交互用 Playwright。保留既有测试，不新增手写 Hook 调度器或 VM 装载框架。页面交互改动验证实际页面，性能结论限定构建、设备和样本。
- 按风险选择 lint、类型检查、测试和构建，检查差异。变更同步相关正式规范和中文迭代记录，同一主题续写，独立主题在 `docs/迭代文档/` 按日期新建。写明目标、范围、决策、变化、根因、降级、验证、边界和建议。纯问答及只读任务不写文件。
- 以下框架自动维护段落受仓库访问边界约束，不读取忽略目录。

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
