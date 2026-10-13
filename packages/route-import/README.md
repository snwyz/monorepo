# 路线来源解析与候选校验

`@roadbook/route-import` 负责确定性来源解析、路线提取契约和候选领域校验，运行库基线为 ES2019。不依赖 React、Next.js、地图 SDK、模型 SDK 或 `@roadbook/route-agent`。

## 职责与入口

| 位置 | 职责 |
| --- | --- |
| `src/domain` | 笔记、经过事件、道路要求、候选证据、来源错误及确定性校验 |
| `src/parsers` | 分享文案、公开笔记 HTML、明确路线行解析 |
| `src/adapters` | 有域名、重定向、体积和取消限制的公开内容读取 |
| `tests` | 本包独立的来源、规则解析与候选校验样本 |

- `@roadbook/route-import`：纯解析、领域类型与校验函数，可在不配置模型时使用。
- `@roadbook/route-import/server`：`createXiaohongshuPublicNoteAdapter`，只在可信服务端装配。
- 执行器、提示词、模型输出解码和模型适配器已迁入 [`@roadbook/route-agent`](../route-agent/README.md)。本包不反向导出 Agent 能力，不保留循环依赖兼容层。

## 解析与校验行为

- `parseXiaohongshuShareText` 提取支持的 HTTPS 分享链接，拒绝伪装域名与带凭据的 URL。
- `parseXiaohongshuNoteHtml` 解析平衡的公开笔记 JSON，不执行外围脚本；仅返回正文和图片元数据，不下载图片、不执行 OCR。拒绝登录空壳及笔记 ID 冲突。
- `parseStructuredRoute` 解析明确路线行和区间车往返；只合并相邻路线交接点，保留重复经过、返回起点及超过 20 点的结果。原地活动不创建移动路段，复杂或可能遗漏信息的文本返回 `needs_model`。
- `validateRouteExtractionCandidate` 接受来源无关的 camelCase 候选，校验连续序号、原文证据、交通方式及相邻道路关联；返回不带提取方法的领域结果。调用方附加 `method` 来源标识。
- `validateRouteReviewCandidate` 校验完整任务、候选 ID、入口依据及道路覆盖率；`roadCoverage` 可独立使用。没有证据的入口仍待确认，覆盖不足的道路仍被拒绝。
- `RouteImportError` 只描述来源或候选错误；非法领域候选使用 `invalid_candidate`。模型 JSON 与 `invalid_model_output` 属于 Agent 包，由其负责映射。

提取候选字段为 `visits[{sequence, sourceName, sourceDay, arrivalMode, evidence}]`、`roadRequirements[{name, fromName, toName, evidence}]`、`uncertainties`。校正候选使用 `places[{sourceName, candidateId, needsConfirmation, reason}]`、`roads[{taskId, candidateId, rejectedCandidateIds, reason}]`、`uncertainties`。候选为未可信输入，不能绕过校验直接作为路线保存。

500 次经过等限制是输入防护，不是会员权益；D 日编号仅保留来源证据，不引入逐日行程。`method` 中的 `model / rules_fallback` 仅描述结果来源，不引入模型调用依赖。

## 使用示例

```ts
import { parseStructuredRoute } from "@roadbook/route-import";

const result = parseStructuredRoute({
  id: "example",
  title: "路线示例",
  text: "D1｜甲地→乙地→甲地",
  images: [],
});
// parsed 为可预览的提取结果；needs_model 由上层决定是否调用 Agent。
```

## 演进边界

后续文件、链接和文本解析继续归本包，统一输出候选并保留来源、分段及坐标语义。GPX、KML、GeoJSON、多来源资产和版本化导入任务目前尚未实现。正式确认保存由路线应用用例负责，本包不读取环境变量、不连接数据库、不直接修改 `RoutePlan`。

当前地点校正仍按名称关联，坐标仍缺少显式坐标系；稳定经过引用与证据元数据属于下一轮契约增强，不把本次拆包记为已解决。

## 验证

```sh
rtk proxy pnpm --config.verify-deps-before-run=false --filter @roadbook/route-import test
rtk proxy pnpm --config.verify-deps-before-run=false --filter @roadbook/route-import lint
rtk proxy pnpm --config.verify-deps-before-run=false --filter @roadbook/route-import build
```

独立测试入口和样本保存在本包。开发工具暂复用已安装的 Web TypeScript、Vitest 和 ESLint，不新增外部工具；独立发布时再迁移工具依赖。本包提供源码出口和 ESM 构建产物；TypeScript 重写相对 `.ts` 后缀为 `.js`。Agent 通过 TypeScript 项目引用构建本包，避免将两包源码编译到同一产物目录。
