# Google 与邮箱验证码登录接入

更新：2026-10-14。状态：认证已完整落到独立 backend，新空库与本地集成验收通过；生产部署及新边界下的真实供应商联调待执行。

## 1. 产品边界

- 用户明确授权本次扩展原 MVP 的账户边界，支持 Google 和邮箱验证码，不再实施微信公众号登录。
- 没有注册入口。身份验证通过后，已有凭据复用用户；首次验证创建稳定 UUID 用户。
- 允许多设备会话；防重复建号、重复验证码消费和重复 Google 回调。
- Google 以已验签的 `sub` 关联身份；邮箱以规范化后的地址 HMAC 唯一关联。同名或相同邮箱文字不自动合并两种登录方式。安全绑定/账号合并需独立的双重验证用例，本轮未启用。
- 登录成功立即关闭弹窗/抽屉，静默更新当前账号和其他标签页；无成功页、成功 Toast、整页刷新或地图重建。
- 登录失败保留可恢复的输入和清晰错误；Google 不可连接时保留邮箱路径。
- 用户从地图上的账号入口主动登录。现有本机路线功能不加登录门槛，不自动上传、迁移或关联本机路线。
- 正式地图账号入口是唯一登录入口；不提供模拟登录页、演示验证码或微信登录兼容入口。

## 2. 分层与接口

权威认证归属 `apps/backend/src/modules/identity-access`：`domain` 定义规则与端口，`application` 编排用例，`infrastructure` 实现 PostgreSQL、Redis、Google、邮件与密码学，`http` 负责请求、Cookie 与网关校验。

Web 的 `domain/identity-access` 只保留账号投影、表单状态和输入提示。浏览器客户端调用同源 `/api/auth/*`；Next 服务端只转发到 backend，不连接认证数据库、不验签、不发送验证码、不持有身份密钥。

| 接口 | 后端行为 |
| --- | --- |
| `GET /api/auth/context` | 创建/复用十分钟浏览器上下文，返回 CSRF、nonce、公开 Google Client ID 与邮箱开关 |
| `GET /api/auth/session` | 从 HttpOnly Cookie 查询权威会话及用户状态 |
| `POST /api/auth/email/code` | 后端格式检查、共享限流、持久预算、挑战创建与发信 |
| `POST /api/auth/email/verify` | 校验绑定、时效和摘要；原子计数或消费、建号、会话 |
| `POST /api/auth/google` | 服务端验签、aud/iss/exp/nonce 校验，按 sub 建号/复用 |
| `POST /api/auth/logout` | 撤销当前会话并清 Cookie |

所有响应 `private, no-store`。Web 覆盖客户端自填网关/IP 头，后端先校验共享网关密钥再接受可信 IP；直连后端不能凭自填 XFF/Vercel 头绕过保护。写请求仍在后端独立执行固定 Origin、CSRF、JSON 和 12 KiB 字节上限检查。

Web 只转发必要头、状态、Retry-After 和多条 Set-Cookie，超时或连接失败返回 503。用户令牌不进入 JSON 或本地存储。正式链路必须 HTTPS，网关密钥只提供给两个服务端。

## 3. 邮箱验证码流程

1. 邮箱去首尾空格、统一小写，保留点与 `+` 标签；首期接受 ASCII 邮箱/域名。拒绝多收件人、换行、超长和非法结构。
2. Redis 单次 Lua 同时检查所有额度，通过后原子消耗。键仅包含 HMAC，不保存原始邮箱/IP。
3. PostgreSQL 事务锁定邮箱发送范围，复核 60 秒间隔，预留 UTC 日预算并使旧挑战失效，保存新的五分钟挑战。
4. 事务提交后调用阿里云杭州区 `SingleSendMail`。收件人、发件人、主题和正文均由服务端规则决定，不接受客户端任意邮件内容。
5. 明确拒绝记为 failed；供应商超时、异常或结果不明记为 unknown，不自动重试、不返还预算。unknown 的已发送验证码仍可验证。接口受理不承诺邮件已进收件箱。
6. 验证时 `SELECT ... FOR UPDATE` 锁定挑战。错误次数更新后提交，再返回错误；第五次锁定。浏览器绑定错误、消费/过期/被替换的挑战不签发会话。
7. 验证成功后，凭据唯一查找/创建用户、创建会话、消费挑战在同一事务内提交。会话写入失败时全部回滚。

验证码使用密码学随机六位数字；摘要绑定用途、challenge ID 和服务端 HMAC 密钥。邮箱 AES-256-GCM 加密，密文带 v1 标记和随机 IV；查询键为独立用途的 HMAC。没有明文验证码数据库列、日志或生产万能验证码。

## 4. Google 与会话

Google 官方 `google-auth-library` 验证公钥签名、audience、issuer 和有效期；额外严格检查过期与 nonce。公开密钥由官方库缓存，供应商请求设置超时，不使用 tokeninfo 作为生产认证服务。

浏览器 nonce 派生自服务端签名的 HttpOnly 上下文。`login_proof_hash` 唯一约束阻止相同 Google nonce 重复签发会话；新上下文不能重放旧 token。仅请求基础身份，不请求 Gmail、Drive 权限，也不依赖 Google Client Secret。

会话为 32 字节随机不透明令牌，仅存 HMAC 摘要。固定 30 天有效，多设备并存。生产 Cookie 使用 `__Host-` 前缀、Secure、HttpOnly、SameSite=Lax、Path=/、无 Domain；localhost 使用独立开发 Cookie 名。每次账户查询校验 PostgreSQL 会话撤销、过期与用户 active 状态，不以旧 Redis 缓存授权。

登录成功响应直接携带最小可信账号信息。当前页面以此更新状态；BroadcastChannel 只发送会话变化信号，不传播账号资料或令牌。其他标签页和恢复前台时重新查询服务端。关闭表单后取消客户端请求并隔离迟到 UI 结果；取消请求不能撤销服务端已经提交的业务。

## 5. 额度与故障策略

| 维度 | 初始阈值 |
| --- | --- |
| 邮箱发送间隔 | 60 秒；Redis + PostgreSQL 双重保护 |
| 每邮箱发信 | 5 次/小时窗口、10 次/24 小时窗口 |
| 每来源 IP 发信 | 10 次/10 分钟窗口、30 次/24 小时窗口 |
| 全站发信 | 10 次/分钟窗口；默认 200 次/24 小时窗口 |
| 持久费用边界 | 默认 200 次/UTC 日，在 PostgreSQL 原子预留 |
| 验证请求 | 每 IP 30 次/10 分钟，每 challenge 10 次/10 分钟，全站 300 次/分钟 |
| 每个有效验证码错误尝试 | 最多 5 次，权威次数保存在 PostgreSQL |
| Google 验证 | 每 IP 20 次/10 分钟，全站 100 次/分钟 |
| 所有身份接口 | 每 IP 120 次/分钟，全站 3000 次/分钟 |

Redis 使用从首次受理开始计时的固定 TTL 窗口，不是严格滑动窗口；窗口交界可能出现短时叠加，60 秒邮箱间隔与更短窗口另行约束。限流返回 429 和 Retry-After；Redis、数据库或未知配置故障返回 503。禁止回退内存限流或模拟成功。Redis 重连期间请求失败关闭；异步复制故障可能丢计数，因此日发送硬上限另由 PostgreSQL 预留维护，不因超时/失败退还。

Web 生产入口仅信任 Vercel 写入的 `x-vercel-forwarded-for`，不接受 XFF/CF 头；本机开发统一来源为 127.0.0.1。后端仅在网关凭据正确后接受专用来源 IP 头。其他部署入口需另加受信代理适配。

应用限流不能替代网络层 DDoS 防护，也不能保证所有正常用户免受恶意额度耗尽影响。上线前配置并核验 Vercel 边缘防护与发信预算告警；本轮未更改控制台防火墙、购买防护或部署。不同环境应使用独立库、Redis/命名空间和凭据；如共用同一阿里云额度，必须额外统一供应商全局预算，不能简单各开 200 次。

## 6. 配置与实施门禁

- 后端：[配置模板](../../../backend/identity-access.env.example)，[本地启动](../../../backend/dev-infrastructure/README.md)。数据库、Redis、独立 HMAC/加密密钥、Google 与邮件配置仅注入 backend 进程；应用不自动读取任何 `.env`。
- Web：[转发配置](../../identity-access.env.example)，仅 `AUTH_BACKEND_URL` 与 `AUTH_GATEWAY_KEY`。正式后端地址必须 HTTPS，网关密钥为双方共享的随机 32 字节值。
- 本机公开开发模式只允许回环地址，邮件默认关闭且没有默认 Google Client ID。本次用户已另行授权必要配置切换到后端私有环境文件，使用 `run-backend.sh --configured` 启动；真实供应商调用需要独立验收。
- 当前版为新基线，旧数据、旧模型、Demo seed 与迁移链均已废除。仅执行当前空库 SQL，不复制或升级旧库。
- 四个指定旧 Roadbook 卷已获准清空，新环境统一为 `roadbook-local`。其他项目和生产环境不属于本次操作范围。
- 生产 backend 部署、TLS、边缘防护、预算告警、真实邮件/Google 与真机验收另行完成；不会把本机测试写成生产已通过。

## 7. 数据治理与后续验收

- 挑战建议在过期 24 小时后分批清理；过期/撤销会话建议在 30 天观察期后清理；预算保留 90 天。清理计划为上线待执行项，不在请求中隐式删除数据。
- 邮箱凭据保留至用户注销/换绑流程；本轮未提供账户删除、找回、换邮箱或身份绑定入口。相关能力启用前需明确保留、审计、备份删除传播。
- HMAC 与加密密钥轮换需要独立的版本化方案和跨版本唯一性验证，不能只替换环境变量。
- 上线前至少执行真实 PostgreSQL 的并发同邮箱建号、同验证码消费、五次错误计数、Google 重放、日预算边界以及运行角色 DDL 拒绝测试。
- Redis 需要执行多实例并发、TTL、断连恢复及故障关闭测试。本机实际 Lua、保存点与跨连接锁测试已通过，生产仍需独立验收。
- 真机软键盘、One Tap/FedCM、邮件送达/垃圾箱和 LCP/CLS 单独验证；UI 截图不能替代这些证据。

依据：[Google 服务端验签](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)、[Google GIS 接口](https://developers.google.com/identity/gsi/web/reference/js-reference)、[阿里云发信签名](https://help.aliyun.com/en/direct-mail/signature)、[Vercel 来源请求头](https://vercel.com/docs/headers/request-headers)。
