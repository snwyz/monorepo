# 后端本地基础设施与新基线

更新：2026-10-14。本版本从空库建立，不接收旧表、旧账号或 Demo 数据，不存在历史迁移链。

## 运行边界

- 唯一 Compose 为根目录 `docker-compose.yml`，项目名 `roadbook-local`。
- PostgreSQL 17：`127.0.0.1:15432`，数据库 `roadbook_dev`；Redis 7.4：`127.0.0.1:16379`。
- PostgreSQL 上限 1 GiB，Redis 上限 256 MiB；Redis 使用密码、AOF、noeviction。
- 两个持久卷为 `roadbook-local_postgres-data`、`roadbook-local_redis-data`。
- 后端作为独立 Node 进程在 `127.0.0.1:3001` 运行，Web 在 `localhost:3000`。
- 公开开发密码与三个固定开发密钥只适用于本机回环环境；生产必须重新生成独立凭据。
- 脚本不读取 `.env`，不拉取镜像，不安装工具，不提供清空卷命令。日常停止保留数据。

## 初始化与启动

从仓库根目录执行：

```sh
rtk proxy bash apps/backend/dev-infrastructure/control.sh config
rtk proxy bash apps/backend/dev-infrastructure/control.sh start
rtk proxy bash apps/backend/dev-infrastructure/control.sh check
rtk proxy pnpm --config.verify-deps-before-run=false --filter backend dev:local
```

首次空卷启动由 PostgreSQL 执行初始化脚本：创建管理员之外的结构管理角色 `roadbook_owner` 和运行角色 `roadbook_runtime`，以结构管理角色执行 [baseline.sql](../../../packages/db/prisma/baseline.sql)，最后授予运行角色六表的 SELECT/INSERT/UPDATE。运行角色不能建表、建 schema、删除行或拥有表。重复执行基线会拒绝，不会静默覆盖现有库。服务启动不会对已有库自动改表。

基线结构为 `identity` 下六张表：用户、Google 外部身份、邮箱凭据、会话、邮箱挑战、日发信预算。`public` 不包含业务表或迁移记录；不执行 seed。

`status` 查看状态，`stop` 停止服务。`check` 核验结构与权限，使用回滚事务验证读写和越权拒绝；Redis 探针自动到期。

## 真实登录配置

后端使用 [配置模板](../identity-access.env.example)，通过进程环境注入真实 Google Client ID、邮件配置和独立密钥。`dev:local` 默认 `AUTH_EMAIL_ENABLED=0`，不存在默认验证码或认证成功后门。提供 Google Client ID 后可启用 Google；邮件配置齐全并设置 `AUTH_EMAIL_ENABLED=1` 后可使用邮箱。本次已按用户单独授权，将必要配置无回显切换到后端私有 `.env.local`，并移除 Web 中的后端专用配置；没有复制数据库数据。日常脚本不自动查找旧配置。

Web 仅使用 [转发配置](../../roadbook-web/identity-access.env.example)。本机缺省连接 3001 端口，并使用与后端一致的公开开发网关密钥。正式环境必须显式配置 HTTPS 后端、相同的随机网关密钥，后端 Origin 设置为 Web 的准确来源。数据库、Redis、HMAC、邮箱加密与发信密钥只注入后端。

真实配置启动使用明确入口（配置文件须已存在）：

```sh
rtk proxy bash apps/backend/dev-infrastructure/run-backend.sh --configured
```

该入口只由 Node 显式加载 backend 的私有配置；`dev:local` 仍是公开开发默认值模式。生产用部署平台注入环境，不使用本机启动器。

## 验证

```sh
rtk proxy pnpm --config.verify-deps-before-run=false --filter backend test:integration
rtk proxy pnpm --config.verify-deps-before-run=false --filter backend typecheck
rtk proxy pnpm --config.verify-deps-before-run=false --filter backend build
```

存储测试只允许固定本机目标。保存点测试全部回滚；跨连接与 HTTP 测试创建独立临时库，完成后删除该临时库，不在开发业务库留下合成账号。邮件供应商在测试中替换为合成实现，Google 验签使用本地生成签名；这些证据不代表新部署环境的真实供应商验收。

生产首期方向为 Vercel Hobby Web 加上海独立 backend、PostgreSQL、Redis，详见 [部署及切换方案](../docs/Vercel与上海服务器部署及切换方案.md)。本目录仍只服务本机开发；生产使用单独配置，Hobby 用途资格、边缘防护与生产联调须独立验收，不在本轮自动部署。
