# 私人路线 MVP 数据库设计卡

2026-12-17。以下为 P3 / P4.1 本次代码契约，覆盖旧方案中涉及本期的字段和流程。预览与生产均已备份、增量建表、授权和发布。身份六表继续使用原基线。本期仅新增四张 planning 表和一张 platform 表，不导入本机路线，不做公开检索、关注、指定用户 ACL、裁剪或会员。

[增量 SQL](../../../packages/db/prisma/enable-route-planning.sql) · [最小权限](../../../packages/db/prisma/grant-route-planning.sql) · [Prisma](../../../packages/db/prisma/schema.prisma) · [后端模块](../src/modules/route-planning)

## 关系与写入

```mermaid
erDiagram
  identity_user ||--o{ planning_route_plan : 拥有
  planning_route_plan ||--|{ planning_route_revision : 产生版本
  planning_route_revision ||--o{ planning_control_point : 包含有序点
  planning_route_revision ||--o{ planning_route_share : 固定分享版本
  planning_route_revision o|--o{ planning_route_plan : 独立派生
  identity_user ||--o{ platform_idempotency_record : 记录操作
```

主表的 (id, version) 指向当前修订。每次云端保存追加修订和有序点。数据库、请求、回执和历史版本不保存道路坐标串、里程或耗时。恢复、预览和 Fork 均保留指定版本的控制点与规划设置，具体道路、距离和耗时可能随供应商数据变化。控制点随版本增长，运行账号不需 DELETE 权限。删除递增版本，写最小墓碑并撤销全部分享。少于两个点可保存草稿，不能分享。

## 共用约束和治理

负责人为 backend 路线模块维护者，幂等表归平台持久化维护者。本期唯一写入口为后端路线用例。以下字段默认非空、无默认值，带 ? 的允许为空。id 由后端生成 UUID，时间为 UTC timestamptz，创建时间默认 now()。主体从有效会话解析，写事务再锁定用户与会话检查状态。业务时间、位置、地址、路线、轨迹、分享和归属均按私有数据管理。不得采集为 AI 语料或纳入公开搜索。除特殊说明，外键删除及更新均为 RESTRICT。

### planning.planning_route_plan · PlanningRoutePlan

- 路线聚合根。id UUID 主键，owner_id UUID 引用身份用户，name varchar(200) 非空白，strategy varchar(32) 仅 highway 或 avoid-highway。version bigint 默认 1，范围 1 至 JS 安全整数上限。created_at、updated_at 默认创建时间，deleted_at? 为空表示未删除。
- forked_from_plan_id?、forked_from_revision_id? 均为 UUID，普通创建均空，派生时共同指向固定源修订，禁止引用自身。源物理清理时 SET NULL，无权据此读取源。唯一 (id,owner_id)，(id,version) 延迟外键在提交时要求存在对应修订，解除创建时的循环依赖。
- 本人列表用 owner_id、updated_at 和 id 倒序部分索引，游标包含时间和 ID。普通 owner 索引覆盖已删除行及账号清理，来源索引用于清理派生关系。更新使用 owner、基础版本和未删除条件，失败返回冲突或不可见。

### planning.planning_route_revision · PlanningRouteRevision

- 不可变版本。id UUID 主键，(plan_id,owner_id) UUID 复合外键指向本人路线。version bigint 与主表同范围，schema_version int 默认 1。snapshot jsonb 上限 256 KiB，仅含名称、策略、地图供应商 provider 和行程范围 scope（one-way 或 round-trip），删除时为空对象。change_source varchar(16) 限 user、fork、restore、deletion。created_at 为提交时间。
- 唯一 (plan_id,version) 支持历史倒序读取，(plan_id,id) 供来源引用，(plan_id,id,owner_id) 供分享引用。用户不可改写已提交版本。

### planning.planning_control_point · PlanningControlPoint

- 修订明细。plan_id UUID、version bigint 关联修订，point_id varchar(128) 为稳定点标识，三列构成主键。仅当治理流程物理清理修订时 CASCADE。position int 从 0 开始，(plan_id,version,position) 唯一，写入由数组顺序生成。name varchar(200)、address varchar(1000) 允许地址为空串。latitude、longitude 为 numeric(9,6)，纬度 ±90、经度 ±180。coordinate_system varchar(16) 默认 gcj02。
- travel_mode_to_next varchar(16) 限 driving、cycling、walking，末点记录可选返程的方式。按相邻有向点对读取和校验，重排时丢弃失效连接。当前应用使用与 Web 一致的 20 点限制，数据库无固定点数限制。

### 可重建算路结果

- 浏览器在每个工作区按供应商、路线、有向端点 ID 和坐标、出行方式及适用的驾车策略复用路段。最多 128 段，序列化正文合计上限 20 MiB，达到任一上限时淘汰最久未使用的路段。写入后最长保留 30 分钟，命中不续期。命中 Redis 时扣除请求耗时并沿用剩余有效期。到期定时清理，读取时再次检查。删除路线会清除对应缓存，切换云端账号或退出工作区时清空。页面刷新后不恢复内存缓存。更名无需算路，单程改往返可复用去程。
- 私人编辑仅使用浏览器缓存。分享预览未命中时，Web 地图代理携带令牌向 backend 内部接口 POST /api/internal/route-leg-cache 请求。后端验证网关和来源 IP，复查分享有效性、作者状态、方案与修订、地图供应商、方向、策略、方式及返程范围。浏览器不得直接访问内部接口，客户端不提供缓存正文或键。
- 复用 SUPPLIER_REDIS_URL 连接，以 AUTH_NAMESPACE 隔离环境。键为版本化前缀和路线 UUID、固定修订 UUID、供应商、路段序号的 SHA-256 摘要。同一版本的多个有效分享链接可以复用。Redis 只保留渲染所需的首选路段坐标、道路名称及指标，无账号、地点名、地址、令牌或分享授权。坐标是敏感数据，禁止记录请求查询串、正文或进入公共 CDN。
- 30 分钟固定 TTL，单段正文最大 512 KiB，每个环境最多 1024 段，正文预算生产 192 MiB、预发 32 MiB、未配置时 64 MiB，另计索引、锁、Redis 元数据及分配开销。超过上限的结果仅当次使用。按最近使用顺序淘汰，命中不续期，12 秒随机短锁控制并发回源，回填校验持锁者。争抢时最多重查 4 次，仍忙则提示重试。失败不写为成功，Redis 结果缓存不可用时仅在授权、限流成功后走现有算路代理。授权失败时拒绝。正文键由 Redis 自动过期，索引在下一次操作时清理并设有到期时间，不轮询刷新已打开的地图。缓存和算路不参加保存事务。
- 撤销最后一个有效链接后清理该修订，删除路线后清理整条路线，包括未完成的回填锁。清理失败时由 TTL 兜底，每次访问和回填仍须验权。已渲染的地图不受远端主动擦除。地图供应商短期缓存与分享许可仍需按实际合同核对。停用缓存或过期不影响版本恢复和 Fork。没有私有轨迹对象存储依赖，未来导入的真实轨迹单独评审。

### planning.planning_route_share · PlanningRouteShare

- 分享关系。id UUID 主键，(plan_id,revision_id,owner_id) UUID 复合外键并建索引，绑定分享者的固定版本。token_hash varchar(64) 唯一索引。后台用独立用途 `route-share-v2` 与随机分享 ID 生成 HMAC-SHA256，前 16 字节经无填充 Base64URL 编码生成 22 位区分大小写的分享码。库中仅存分享码的 SHA-256 十六进制摘要。allow_fork boolean 默认 true，创建界面允许关闭。created_at、expires_at?（默认不过期）、revoked_at?（空为未撤销）。仅允许更新撤销时间。
- 分享 URL 为 `/s/{分享码}`，旧查询参数链接失效。浏览器经 X-Route-Share 传递，令牌不进入后端路径及回执。页面关闭 Referer，Web、网关、监控日志须隐藏分享路径中的短码、查询参数与敏感请求头。持链接可看固定版本的名称、地址、点位与规划设置，不能访问作者身份、其他版本或对象键。作者停用、原路线删除、到期或撤销后拒绝新读取和 Fork。已加载内容无法远程收回。复制前后两次检查分享，最终事务锁定授权并核对源修订及目标账号。

### platform.platform_idempotency_record · PlatformIdempotencyRecord

- 平台成功回执。actor_id UUID 引用用户，operation varchar(32)、idempotency_key UUID 与主体组成主键。request_hash varchar(64) 为请求摘要，result_ref jsonb 上限 1 KiB，仅存目标 ID、版本及必要的分享 ID。created_at 与 expires_at 记录 24 小时重试窗口，按过期时间建立清理索引。重试相同请求返回原回执，不同请求返回 409。浏览器在当前操作页面保留失败请求键，刷新后不自动重放。
- 事务咨询锁序列化同一操作键，提交写入时同步记录成功回执。没有异步投影，不预建 outbox。版本、控制点、授权变化、幂等回执任一失败均回滚。禁止用算路成功替代云端提交成功。

## 同源协议与发布门禁

| 请求 | 行为 |
| --- | --- |
| GET /api/route-plans，GET /api/route-plans/{id} | 本人目录、当前版本详情 |
| POST /api/route-plans，PUT 或 DELETE /api/route-plans/{id} | 新建、按 baseVersion 全量编辑或软删除 |
| GET /api/route-plans/{id}/revisions，POST /api/route-plans/{id}/restore | 历史列表、按 version 恢复为新版本 |
| GET 或 POST /api/route-plans/{id}/shares，DELETE /api/route-shares/{id} | 管理固定版本分享 |
| GET /api/shared-routes，POST /api/shared-routes/fork | 匿名预览、登录后复制 |

- 列表每页 50，按 before 续读。写入带同源、CSRF、会话、账号一致性和幂等键检查。Web 与后端限 4,000,000 字节，线上网关仅对路线入口放宽。身份接口保持 12 KiB。路线后端按需增加最多 2 个连接。不因缓存失败延迟本人保存。
- 本次已单独取得两套环境的建表授权。后续结构变更仍需单独授权。先核验备份、身份六表和是否有同名 schema，再由结构管理角色一次执行增量 SQL，按环境指定 psql 变量 runtime_role 后授予最小权限。新增外键需锁身份表，等待上限 3 秒。失败回滚排查，不重跑空库基线。禁止启动时建表、安装扩展、回填旧路线。回退先停写并恢复上版服务，保留已写数据。
- 上线前核实供应商允许短期缓存和分享，接好 Redis 和日志脱敏，验证权限、锁冲突、篡改归属、过期链接、恢复和跨账号副本独立性。数量、并发、载荷分布与保留期限待实测和产品确认。主表按路线增长，版本与控制点按保存次数增长，同一修订在路线行锁内复用摘要匹配的有效可保存链接，独立分享请求各记录一条幂等回执，道路缓存按容量上限淘汰。索引按用户、主键和版本等高选择性条件设计，额外唯一索引增加写成本，需以真实分布验证执行计划。
- 运行身份无 DELETE/DDL。过期回执、软删除正文、撤销记录和备份由独立治理流程清理，清理前复核当前及历史引用并保留并发保护窗口。恢复备份后重放删除与撤权。上述清理任务、供应商许可、容量和恢复演练尚未验收。
