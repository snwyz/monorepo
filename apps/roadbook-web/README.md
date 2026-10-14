# Roadbook Web

当前版本为 2026-10-14 新基线。Web 使用 Next.js App Router，提供全屏地图路线规划、本机多方案、地图服务代理，以及 Google 与邮箱登录界面。

## 职责与入口

- 正式页面：`app/page.tsx` 组合路线工作台；账号入口位于 `components/identity-access`。
- 浏览器状态与请求编排位于 `hooks` 和 `application`，领域模型位于 `domain`，外部能力适配位于 `infrastructure`。
- 认证权威实现全部位于 `apps/backend/src/modules/identity-access`。Web 的 `/api/auth/*` 只做同源转发，不持有数据库、Redis、邮件凭据或身份签名密钥。
- 地图算路统一使用 `/api/amap/route`、`/api/tencent-map/route`，显式传入 `mode=driving|cycling|walking`。
- 本机路线保存在当前浏览器，登录不自动同步路线；笔记导入验证页仍是独立开发验证能力，尚未接入正式保存。

## 本地启动

在仓库根目录执行：

```bash
rtk pnpm infra:start
rtk pnpm dev:backend:local
rtk pnpm dev:roadbook-web
```

后端和 Web 在不同终端运行，默认分别监听 3001、3000。本机公开后端模式不启用真实邮件或 Google；已有私有配置的启动方式见 [后端本地说明](../backend/dev-infrastructure/README.md)。

Web 服务端转发变量见 [身份配置模板](identity-access.env.example)；地图配置见 [工作入口中的环境变量](AGENTS.md#63-环境变量)。配置按应用注入，根目录不提供旧数据库、JWT、微信或上传服务模板。

## 开发与验证

- [工作入口与规范路由](AGENTS.md)
- [登录接入规范](docs/需求文档/Google与邮箱验证码登录接入.md)
- [后端与数据库新基线](../backend/docs/README.md)
- [验证记录](docs/验证文档.md)

```bash
rtk pnpm --filter roadbook-web typecheck
rtk pnpm --filter roadbook-web test
rtk pnpm --filter roadbook-web build
```

当前登录只通过真实后端认证，不保留微信与邮箱模拟登录页面。数据库仅从空库建立当前基线，不提供 Demo seed、旧接口兼容或历史数据迁移。小程序已停止推进，目录保持本次清理前状态。
