# P1/P2 生产交付准备

> 2026-12-15 已正式部署。当前架构和回退以[上海生产执行记录](production/README.md)为准。下文保留早期准备阶段的历史状态。

2026-10-25 上海实施补充：内部 backend、六表数据库、Redis、IP HTTPS 和自动续期已部署验证；此前跨云超时已在未修改配置的情况下恢复；保留新加坡Preview，供应商关闭模式下的基础预览验收通过，具体网络根因尚未确定。真实供应商保持关闭，当前状态及后续门禁见 [预览环境执行单](预览环境执行单.md)。

2026-10-25：本机路线备份、共享熔断/缓存/指标、隔离 Web 生产构建及 linux/amd64 后端镜像已完成本机验证；随后预览实施状态见上方说明，尚未执行数据库备份恢复。生产上线仍按部署专项方案门禁执行。

## 配置与执行边界

- 从仓库根目录用本目录 Dockerfile 构建；`NODE_IMAGE` 默认固定已验收的 Node 24 摘要，升级时必须核验新摘要及 pnpm 兼容性。构建会下载镜像和依赖，实施前单独确认网络与安装范围。产物当前包含构建依赖，后续裁剪须验证 pnpm 符号链接完整性。
- Compose 必须显式指定三个镜像摘要及三个受限配置文件绝对路径。backend 配置不能包含数据库管理凭据；PostgreSQL 管理凭据只给数据库容器。Redis 文件提供 `REDIS_PASSWORD`。这些文件放在部署主机受限目录，不能进入仓库。
- PostgreSQL 容器创建空数据库不等于身份表就绪；结构管理角色、六表初始化和运行权限按原规范单独授权执行，Compose 不挂载自动初始化 SQL。
- 当前容器网关使用 nginx.shared-ip.conf.example 和生产网络覆盖文件。管理入口与就绪接口经 SSH 在对应容器内部验收。宿主机回环模板只适用于旧拓扑。
- 本次接口新增单次许可与回报契约：先发布 backend 并验证许可响应/就绪，再发布 Web；旧 backend 缺少许可时新 Web 会拒绝外呼。回退须核对两端契约兼容，不能只回退 backend。
- 日常发布仅更新 backend 镜像摘要；回退到上一已验收镜像。禁止 `down -v`、自动迁移或在发布中恢复旧数据库。

Vercel 项目根目录设置为 `apps/roadbook-web`，使用该目录 vercel.json 的构建入口。早期仅配置 Preview，当前已另行配置 Production。

## 新配置契约

| 配置 | 持有方 | 规则 |
| --- | --- | --- |
| SUPPLIER_BACKEND_URL | Web | 后端 HTTPS 根地址 |
| SUPPLIER_GATEWAY_KEY | Web、backend | 独立的 64 位十六进制密钥，不得与 AUTH_GATEWAY_KEY 相同 |
| SUPPLIER_REDIS_URL | backend | 私有 Redis 地址；共享账号使用同一实例 |
| SUPPLIER_QUOTA_POLICIES | backend | JSON，键为 amap/tencent/tesla/elevation；未配置供应商拒绝调用 |
| SUPPLIER_CACHE_NAMESPACE | backend | Tesla 缓存按环境隔离；共享额度仍按供应商账户统一 |
| SUPPLIER_QUOTA_ENABLED | Web | 本机显式设置 1 时启用；生产始终检查，不能用 0 绕过 |
| HEALTH_GATEWAY_KEY | backend、运维 | 独立 64 位十六进制探针密钥 |

策略值包含 `account`（账户额度范围标识）、`intervalMs`（共享最小调用间隔）、`daily`（首次调用开始的固定 24 小时窗口额度）、`perMinute`（可信来源 IP 每分钟额度）。例如 `{ "amap": { "account": "production-account", "intervalMs": 400, "daily": 1000, "perMinute": 30 } }` 仅为格式示例，不能代替实际供应商预算审批。

同一供应商账户跨 Web 实例/环境必须使用相同 account、Redis 与策略，密钥轮换会改变主体摘要键但不会改变全局账户窗口。各接口共用更保守的供应商总额度；有不同接口硬限制时按最严格值配置，后续再细化接口策略。拒绝返回 429/Retry-After，依赖故障 503；重试重新占用。Redis 丢计数不保证费用绝不超支。SDK 直连和离线生成脚本必须使用独立额度凭据或另行接入，不能与生产共用未纳管额度。

`GET /api/health` 是存活检查；`GET /api/health/ready` 使用 `x-roadbook-health-key` 检查身份配置、实际运行账号读取身份表与 Redis PING。`GET /api/supplier-usage/ready` 使用 `x-roadbook-quota-key` 检查独立网关密钥、非空有效策略、Tesla 缓存命名空间（启用时）与 Redis。Compose 已包含两项应用就绪和 PostgreSQL/Redis 健康检查。两项均通过才能认定完整就绪；未启用身份的环境身份就绪返回 503。

额度日志仅记录固定供应商类别、状态和耗时，可聚合计量；没有记录密钥、IP、坐标与路线内容。日志轮转由 Compose 限制。上海自托管 Web 的可信入口适配和同域演练仍待实施，不能伪造 VERCEL=1。

## 备份恢复

`backup.sh` 使用已安装的 PostgreSQL 客户端、GPG 和 sha256sum。通过标准 PG 环境、受限 PGPASSFILE、BACKUP_RECIPIENT、BACKUP_DIRECTORY 注入配置。备份直接流式加密，不生成明文文件；失败保留 partial，成功另生成 SHA256。必须由获准上传流程将加密备份及校验文件上传独立私有存储，并下载验证；脚本完成不代表异地备份完成。

`restore.sh` 只接受一个加密备份路径，并要求 PGDATABASE 与 RESTORE_DATABASE_CONFIRM 一致。校验摘要、拒绝非空库、单事务恢复，随后撤销旧会话并使未消费验证码失效。恢复和后置治理失败时保持认证关闭；不自动重试到非空库。

生产恢复前必须具备独立删除/撤权记录和完整密钥材料；恢复后按六表规范授予最小运行权限、重放删除/撤权、核对当日邮件真实用量及预算。未完成时保持 AUTH_ENABLED/AUTH_EMAIL_ENABLED 关闭。脚本不自动删除任何有效备份，保留期、独立存储上传与告警渠道需确认。RPO/RTO 仍需实测。

## 当前验收边界

P1/P2 的本机实现与验证已覆盖本机导出导入、共享额度、熔断、聚合计数/耗时、Tesla 有界共享缓存和生产构建。具体阈值、配置归属、SDK 直连限制和验收门禁见 [P1/P2 配置与验收清单](P1P2配置与验收清单.md)。当前指标提供受保护的查询接口，外部告警通知尚未接入。

镜像已在本机实际构建：`roadbook-backend:p1p2-20261025`，平台 `linux/amd64`，运行用户 `node`（UID 1000），只读根文件系统与禁用提权启动通过，存活接口 200，未授权就绪入口 403。已固定 Node 基础摘要 `sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205`。应用镜像配置摘要 `sha256:81bde6390f6e1b96ad4365ab6780020098f36d58bccca68adc224d8fa75466c7`；构建证明可能使 manifest list 摘要随重建变化，发布时取实际仓库摘要。

Web 隔离构建通过，浏览器验证使用合成路线并阻断外部网络；不能代表真实地图可用时间、真机弱网 LCP 或真实供应商流程通过。基础预览联通与关闭门禁已通过，跨云长期稳定性尚未验收；真实地图 Key 来源限制、生产 TLS、异地备份上传、数据库恢复和上海 Web 入口迁入仍需实际环境验收。Docker 方便打包和迁移，但数据卷与密钥需单独迁移，升降配仍须容量与恢复验证。
