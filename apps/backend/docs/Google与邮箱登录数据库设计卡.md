# Google 与邮箱登录数据库设计卡

更新：2026-12-22。当前六表由 apps/backend 身份仓储写入；全新本机库初始化与权限验收通过，无旧数据迁移。

## 1. 共同约束

- 每个环境独立 PostgreSQL 与 Redis；一个库中使用 `identity` schema，单主权威写入。
- 所有业务写入由 backend 身份仓储负责；运行角色只需本文六表的必要 SELECT/INSERT/UPDATE，不拥有 schema，不授予 CREATE/ALTER/DROP。
- 空库基线：[baseline.sql](../../../packages/db/prisma/baseline.sql)。Prisma 只映射当前六表，没有历史迁移或 seed。
- 旧模型与枚举已废除；public 无业务表，新版与旧接口不做兼容。
- 服务端 UUID 主键；预算例外为 UTC 日业务主键。时间均为 timestamptz；摘要为用途隔离 HMAC-SHA256；邮箱 AES-256-GCM 带 v1 密文。
- PK/UQ/FK/CHECK/index 名称固定在 SQL 中；表名、schema 不接受用户输入。Prisma 不能表达的 CHECK 以基线 SQL 维护，后续 diff 不得无意删去。
- 数据库不保存 IP、User-Agent、Google 头像或外部 access/refresh token。Google 已验证邮箱用于会话级脱敏提示。2026-12-20 本地版本增加外部身份加密联系信息，供账号运维查询，未迁移、未部署。通过下述关联验证后建立邮箱登录凭据，不依赖可选的外部身份补存列。日志不记录连接串、验证码、邮件正文或供应商异常原文。
- 负责人：项目维护者；实际用户量、存储增长、查询计划与 RPO/RTO 尚未实测。按功能建六表，不创建后续会员/路线/UGC 空表。

完整字段类型、长度、默认值见基线 SQL 和 Prisma 模型，下列卡片记录语义、事务、查询与治理。

## 2. identity.identity_user / IdentityUser

| 设计项 | 内容 |
| --- | --- |
| 职责 | 稳定 Web 用户聚合根；首次身份验证后创建 |
| 字段 | UUID id；display_name varchar(100)；status varchar(24)，默认 active；created_at/updated_at 不为空；deleted_at 可空表示尚未进入完成删除状态 |
| 约束 | UUID PK；status CHECK：active/suspended/deletion_pending/deleted；显示名不参与身份匹配 |
| 写用例 | 与首次凭据和首个会话同事务创建；签发会话前锁定并校验 active |
| 查询 | PK 查询；会话 join 按 PK，不扫描用户表；无公开用户列表 |
| 删除 | 子表 FK 为 RESTRICT，避免账户删除级联传播；当前无自动注销/删除接口 |
| 治理 | 显示名来自经过验签的 Google 名称或默认“旅行者”，无发布/AI 授权；保留至后续获准注销流程 |
| 容量 | 每个账户一行，未知规模待测；名称硬上限 100 字符 |
| 发布 | 仅新增，不与旧 public.User 自动回填或合并；无 outbox 消费方，本期不产生跨上下文事件 |

## 3. identity.identity_external_identity / IdentityExternalIdentity

| 设计项 | 内容 |
| --- | --- |
| 职责 | 外部已验证身份到 Web UUID 的关系 |
| 字段 | UUID id/user_id；provider(64)、issuer(255)、subject(255)；created_at |
| 约束 | 唯一 provider+issuer+subject；user_id FK RESTRICT；索引 user_id |
| 写用例 | Google 验签后先按邮箱凭据摘要加锁，再按 subject 加锁，关联与会话同事务；subject 不来自浏览器自由指定字段 |
| 查询 | 复合唯一索引定位身份，user_id 索引支持归属与后续撤销查询 |
| 删除/治理 | 已归属不同 UUID 的凭据不自动合并，解绑及注销需独立用例；无供应商 token 字段 |
| 容量/发布 | 每个 Google 登录身份一行。不导入旧 openid，不批量回填历史邮箱 |

### 3.1 Google 已验证邮箱补存（2026-12-20，本地实现）

- 身份与访问上下文沿用外部身份表、原主键、外键、删除规则与运行权限。新增 email_lookup_hmac varchar(64)、email_ciphertext varchar(768)、email_verified_at timestamptz。三列同时为空表示尚未保存。非空时要求为 Google 官方身份，检索摘要为 64 位小写十六进制，密文为 v1 格式。验证时间记录服务端最近接收已验证地址的时刻。
- 仅在验签、受众、有效期、nonce 和 email_verified 严格为真等条件通过且地址可规范化时补存或更新。会话签发失败整笔回滚。声明缺失、未验证或格式不支持时保留上次验证结果。Web 仍只显示本次登录的脱敏提示。
- 用途 google-email 的 HMAC 与邮箱凭据用途隔离。按 provider、issuer、subject 定位外部身份。历史联系信息可重复，不作为认证证据。注销、解绑时将联系信息与外部身份一并纳入清理和备份恢复后的删除传播。
- [只读工具](账号只读查询.md)按摘要精确匹配。非空部分索引 ix_identity_external_identity_email 预期每次命中少量身份，写入增加一个索引维护成本。无新增外键。上线前在获准的验证库核对查询计划、锁等待、非唯一命中、重复证明回滚与最小权限。复核邮箱用途说明和密钥备份。
- 新库采用更新后的基线。既有库独立授权后由结构所有者执行 [增量脚本](../../../packages/db/prisma/enable-google-email.sql)，包含约束检查与普通索引创建，会占用表锁。未升级时跳过补存。旧版本回退可保留可空列，无需删除数据。

### 3.2 两种登录方式共用账号（2026-12-22，本地修订）

- Google 验签且 email_verified 严格为真后，用规范化地址派生 email 用途的检索摘要。仅 gmail.com 可直接建立关联。其他域名首次关联须同时验证当前浏览器的同邮箱挑战。所有地址保留点号和加号标签。无有效邮箱只允许已有 subject 登录。
- 存在邮箱凭据时复用用户，否则为已绑定的 Google 用户添加凭据。两种凭据均缺失时仅建一个用户。邮箱唯一约束与同一事务锁保证并发一致。已有不同 UUID、不同 Google 身份或其他主邮箱时拒绝换绑。会话签发失败回滚本次绑定，错误验证码仍提交失败计数。
- 无新增表、索引和授权。旧库不要求 Google 联系信息增量。公开 Web 会话仍只展示脱敏地址。本机管理后台列表和详情通过密文及用途摘要校验后展示完整邮箱，命令行工具保持原默认策略。

## 4. identity.identity_email_credential / IdentityEmailCredential

| 设计项 | 内容 |
| --- | --- |
| 职责 | 经邮箱验证码或可信 Google 声明验证的登录凭据 |
| 字段 | UUID id/user_id；email_lookup_hmac varchar(64)；email_ciphertext varchar(768)；verified_at、last_authenticated_at、created_at |
| 约束 | 邮箱摘要全局唯一；user_id 唯一（当前一用户一主邮箱）；user FK RESTRICT；摘要格式 CHECK |
| 写用例 | 验证成功后在挑战锁和凭据事务锁内创建/复用，用户、会话、挑战消费同事务 |
| 查询 | 唯一摘要索引用于登录。签发与读取会话时通过 user_id 唯一索引左连接凭据，不增加表、列或索引。后端校验密文与邮箱摘要后仅向账号投影提供脱敏邮箱，不提供邮箱枚举列表 |
| 治理 | 只存加密地址与 HMAC，验证码本身不在本表；不能随意更换 HMAC 密钥以免重复建号 |
| 容量/发布 | 每个邮箱身份一行；不从历史联系信息回填；换绑/回收与备份删除传播待独立实现 |

## 5. identity.identity_auth_session / IdentityAuthSession

| 设计项 | 内容 |
| --- | --- |
| 职责 | 可撤销的多设备会话权威记录 |
| 字段 | UUID id/user_id；token_hash、login_proof_hash varchar(64)；expires_at；revoked_at 可空表示未撤销；created_at |
| 约束 | token/proof 各自唯一；user FK RESTRICT；expires_at > created_at |
| 写用例 | 与身份验证和必要建号同事务创建；重复证明不能签发第二会话；logout 仅更新当前会话 revoked_at |
| 查询 | token 唯一索引服务鉴权；user+expires 支持会话归属；expires 支持有界清理 |
| 治理 | token 明文只发浏览器 HttpOnly Cookie；正常有效期 30 天；过期/撤销后保留 30 天再经授权批量清理 |
| 登录设备 | 会话新增 device_hash varchar(64)、device_label varchar(64)、last_seen_at timestamptz。三列同时为空代表未识别的历史会话，或同时有值。每账号按设备摘要分组，使用现有 user+expires 索引，不加新表、索引或权限 |
| 来源与治理 | 登录成功签发 90 天签名随机 HttpOnly Cookie，按账号计算 HMAC。仅存粗粒度系统和浏览器名，不存原始 UA、IP 或 Cookie。标识只用于管理，随会话保留和清理，不用于鉴权、跨账号追踪或 AI |
| 活跃与撤销 | 登录时记录，鉴权成功最多每五分钟更新一次。管理端按用户及预览时的有效会话集合撤销，和操作记录同事务。历史会话不猜测归属 |
| 升级 | 既有库单独授权执行 [设备增量](../../../packages/db/prisma/enable-login-devices.sql)，短时锁表，超时回滚。旧库仍可登录且显示未启用，不回填。回退保留可空列 |
| 容量/发布 | 每次有效登录一行，速率由认证请求额度控制；不驱逐其他设备。清理任务未配置，上线前必须安排 |

## 6. identity.identity_email_challenge / IdentityEmailChallenge

| 设计项 | 内容 |
| --- | --- |
| 职责 | 五分钟、绑定发起浏览器的一次性邮箱验证挑战和最小发送结果 |
| 字段 | UUID id；加密邮箱、邮箱 HMAC、browser_hash、code_digest；status；attempt_count 默认 0；expires_at；consumed_at 可空；created_at |
| 状态 | pending/sent/unknown/failed/consumed/locked/superseded；没有明文验证码或 session token |
| 约束 | PK；状态 CHECK；尝试次数 0–5；有效期晚于创建；仅 consumed 状态允许非空 consumed_at |
| 创建事务 | 邮箱发送锁、60 秒数据库复核、UTC 日预留、替换旧挑战、插入新挑战同事务；供应商调用在事务外 |
| 验证事务 | FOR UPDATE 锁挑战；错误计数提交后返回错误；验证成功时建号或复用账户，签发会话与消费挑战一次提交 |
| 查询/索引 | 主键验证；email_lookup_hmac+created_at DESC 用于发送间隔；expires 支持清理，无公开分页接口 |
| 删除/治理 | 不要求 user FK，因为可能尚未有用户；过期后建议保留 24 小时，再有界清理；限邮箱验证码登录，无 AI/公开授权 |
| 容量/发布 | 默认最多 200 次/UTC 日预留；每日实际量未知，验证行增长和索引计划后调整；无回填 |

## 7. identity.identity_email_budget / IdentityEmailBudget

| 设计项 | 内容 |
| --- | --- |
| 职责 | 单个隔离环境的每日发信调用预留，作为 Redis 丢计数时的持久费用边界 |
| 字段/主键 | budget_day date 是 UTC 日业务主键（唯一性理由）；reserved_count integer NOT NULL，非负 CHECK |
| 写用例 | 在挑战创建事务中 INSERT ... ON CONFLICT ... UPDATE ... WHERE count < limit；无法预留时不调用供应商 |
| 查询 | 主键当天记录，无全表热查询；单行并发串行化，首期上限 200 次/天，后续容量待测 |
| 治理 | 不存个人信息；失败与未知发送不退额；建议保留 90 天，清理另行授权 |
| 发布 | 每环境独立。共用阿里云凭据的多个环境不能各自宣称拥有独立的供应商总配额 |

## 8. 新基线、权限与恢复验收

1. 仅全新空库可以执行 `baseline.sql`；重复初始化拒绝，不进行旧模型升级或数据回填。
2. 运行账号核验六表 SELECT/INSERT/UPDATE；验证创建表、创建 schema 和删除数据均拒绝。
3. 真实 PostgreSQL 多连接验证同邮箱唯一建号、同挑战单次消费、并发五次错误锁定、Google 证明唯一、持久预算上限。
4. HTTP 边界验证未经网关认证的请求拒绝、Origin/CSRF、会话 Cookie、查询与退出，旧接口返回 404。
5. Redis 验证多客户端并发、TTL、断连拒绝；不使用进程内降级。
6. 备份恢复、生产供应商连通性、密钥轮换及数据保留治理需按实际部署验收。

本地结果见 [验证文档](验证文档.md)。后端源码与当前 SQL 是本版本依据，早期 Web 服务端或旧迁移验证不可替代本版本验收。
