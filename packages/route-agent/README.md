# 路线 Agent

`@roadbook/route-agent` 负责路线 AI 辅助的执行控制、模型协议与工作流。当前唯一已实现工作流为笔记路线导入；运行库基线为 ES2019，不依赖 React、Next.js、地图 SDK 或模型 SDK。

## 边界与目录

依赖单向：`route-agent → route-import`。解析包独立维护来源解析和候选领域规则，Agent 消费其公开入口。应用负责注入地图、配置、身份与持久化适配器。

| 目录 | 职责 |
| --- | --- |
| `src/ports` | 模型请求、响应、用量与地图证据查询接口 |
| `src/runtime` | Agent 错误与取消契约 |
| `src/workflows/route-import` | 导入执行器、预算、降级、提示词与模型输出解码 |
| `src/adapters` | BigModel、Chat Completions 兼容协议和 Anthropic Messages |
| `tests` | 执行控制、模型输出、协议和历史响应回放 |

单一工作流的执行控制暂保留在该工作流中；出现第二个真实用例后再提炼通用运行器，不创建未实现的空流程。模型输出先由 Agent 解码为 camelCase 候选，再交给解析包执行领域校验；`invalid_candidate` 映射为原有 `invalid_model_output`。

核心入口为 `@roadbook/route-agent`，模型网络适配器只从 `@roadbook/route-agent/server` 导入。来源网络适配器仍从 `@roadbook/route-import/server` 导入。服务端配置和凭据不进入浏览器包。

## 接入

```ts
import { createRouteImportHarness } from "@roadbook/route-agent";
import { createBigModelAdapter } from "@roadbook/route-agent/server";
import { createXiaohongshuPublicNoteAdapter } from "@roadbook/route-import/server";

const harness = createRouteImportHarness(
  {
    model: createBigModelAdapter({ apiKey: 服务端注入的密钥, model: "glm-5.3-flash" }),
    contentSource: createXiaohongshuPublicNoteAdapter(),
    mapEvidence: 应用注入的地图证据查询器,
  },
  { extractionMode: "rules_first", maxModelCalls: 2, maxRetries: 0, timeoutMs: 90000 },
);
const result = await harness.run({ shareText: 分享文案 }, { signal: 请求取消信号 });
```

`extract(note)`、`review(note, evidence)` 可分别调用，每次调用拥有独立预算；`run` 的内容、提取、地图查询和校正共享总预算与超时。

- 默认规则优先、不重试、不自动切换付费模型；`rules_only` 完整流程不调用模型或地图校正。独立调用 `review` 表示显式要求模型校正。
- 输入字符、单次输出 Token、模型调用次数、重试和总时间均有上限；失败尝试仍消耗预算。
- 模型失败只允许回退明确的规则结果；自然语言不能猜测降级。地图或校正失败时保留提取草稿和脱敏诊断。
- 所有草稿为 `needs_confirmation`，不自动保存正式路线。
- 外部取消和总超时覆盖查询、模型与退避；即使适配器忽略信号，执行器也停止等待及后续步骤。已发请求的远端计费不能撤销承诺。
- `usage` 保留供应商输入、输出、缓存与推理 Token；推理用量已包含在输出中。`usageComplete=false` 代表统计缺失，不代表零消耗。
- 观察事件仅包含阶段、状态和调用数，不暴露正文、位置、密钥或内部推理。
- 调用方按职责处理 `RouteAgentError` 与来源的 `RouteImportError`；Web 验证 API 已兼容两者并保留既有响应码。

## 模型与服务端配置

| 配置 | 用途 |
| --- | --- |
| `ROUTE_IMPORT_MODEL_PROVIDER` | `bigmodel`（默认）、`openai_compatible`、`anthropic` |
| `ROUTE_IMPORT_MODEL` | 默认 `glm-5.3-flash`；由服务端显式选择 |
| `ZHIPU_API_KEY` | BigModel 服务端凭据 |
| `ROUTE_IMPORT_MODEL_API_KEY` | 其他适配器服务端凭据 |
| `ROUTE_IMPORT_MODEL_BASE_URL` | 兼容协议必填；Anthropic 可覆盖可信端点 |
| `ROUTE_IMPORT_MODEL_EXTRA_BODY` | 可信服务端参数，不开放给客户端 |

Web 装配保留在 `apps/roadbook-web/infrastructure/route-import/create-route-import-harness.ts`。验证接口仍只在本地开发环境开放；GET 仅返回配置状态，POST 接收结构化数据。协议测试不代表各型号均通过真实联网验收。

## 后续加强顺序

以下均为后续设计，未随拆包实现。

| 顺序 | 能力 | 验收重点 |
| --- | --- | --- |
| 1 | 地图证据适配、稳定 taskId/visitId、坐标系与来源引用 | 同名异地、重复经过、入口和指定道路不误判 |
| 2 | 有限补查与用户澄清 | 每次调用针对未解决问题；次数、时间和费用有界；用户回答后复用有效结果 |
| 3 | 有来源的路线解释与结构化修改建议 | 使用真实路线指标；建议绑定基础版本；展示差异后用户确认 |
| 4 | 持久运行、尝试与工具记录，预算预留核销 | 未知调用结果不能盲目重试；取消、撤权和版本冲突不覆盖路线 |
| 5 | 版本化评估和按需知识检索 | 测顺序、错误落点、歧义、道路约束与成本；私人数据按任务授权 |

遵循 [AI 数据基础与接入设计](../../apps/backend/docs/AI数据基础与接入设计.md) 和 [一致性与故障处理设计](../../apps/backend/docs/一致性与故障处理设计.md)。包定义接口，数据库、Redis 和调度仍由应用基础设施承接；拆包不改变 Next.js＋Vercel 模块化单体部署。建议确认调用路线应用用例，不另建 AI 直接写库通道。

## 验证与样本

```sh
rtk proxy pnpm --config.verify-deps-before-run=false --filter @roadbook/route-agent test
rtk proxy pnpm --config.verify-deps-before-run=false --filter @roadbook/route-agent lint
rtk proxy pnpm --config.verify-deps-before-run=false --filter @roadbook/route-agent build
rtk proxy pnpm --config.verify-deps-before-run=false --filter @roadbook/route-agent typecheck
```

构建通过 TypeScript 项目引用先生成解析包声明；单独 typecheck 前需完成依赖构建。开发工具暂复用已安装的 Web 工具，不新增外部依赖；测试和回放不依赖 Web 文档目录。源码出口与现有 Web 配置、Vitest alias 配套；仓库正常依赖安装会建立 workspace 链接。

回放样本说明见 [样本说明](tests/fixtures/README.md)。离线回放验证兼容性，不作为新一次模型准确率实测。正式地图查询、任务持久化、知识检索、路线建议和保存均尚未上线。
