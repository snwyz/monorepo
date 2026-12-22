# 上海生产环境执行记录

## 2026-12-22 邮箱验证码和 Google 登录生产发布

- 北京时间 03:15 自动备份定时器和服务均正常，退出码 0，归档 SHA-256 校验通过。未新增备份，未执行恢复演练。
- 构建取自本机隔离快照 `6be7e33dd9d7d4deb7ad0f6b09442968de0ff7fe`，父提交 `f395f6f`。快照未推送、未移动分支。Vercel 候选就绪后将 [正式域名](https://qqmap.app/) 从 `dpl_6ycQEthrQfk2btm4TncsCcUopyZy` 切换至 `dpl_H8LV8Me8KGR68CH5ff5dS9Mzg7tQ`。
- 后端由本机 Buildx 构建并通过 SSH 上传，调用仓库发布程序完成容器切换、镜像复核和探针检查。运行镜像 `sha256:8236ac7208e498b5658deb7271118f2d1b8d871cf1c03254b388606a99cad7c6`。共享网关核对模板、预验配置后原位更新并平滑重载。未启动预发，也未更改证书、环境分流或路线接口。
- 本机和生产的两张邮箱相关表已与当前空库基线对齐。禁止直接回退到依赖不同表结构的旧应用版本。优先使用本次已验证镜像或兼容当前结构的版本。详细检查见[后端验证记录](../../docs/验证文档.md)和[Web 验证记录](../../../roadbook-web/docs/验证文档.md)。

## 本机 Admin 发布入口

见[后端发布与回滚](../../../roadbook-admin/README.md#后端发布与回滚)。Admin 的发布路径不启动预发，也不改动共享网关。

首次通过 Admin 切换时，主机在 `/opt/roadbook/production` 创建版本记录 `admin-releases.json` 和覆盖文件 `compose.admin-release.yml`。后者只指定后端镜像。文件存在后，人工维护须使用原项目 `roadbook-production`、原环境文件 `/etc/roadbook/production/compose.env`，按以下顺序合并配置。漏掉最后一份会重新选中旧镜像。

1. `compose.production.yml`
2. `compose.route-cache.yml`
3. `compose.admin-release.yml`

切换时对生产目录加互斥锁，锁内复核容器 ID 和镜像。人工操作不会自动遵守该锁，切勿并行重建。回滚只涉及应用版本。版本记录损坏、主机不可达、镜像丢失或数据库不兼容时，先人工核对容器和原始配置，禁止盲目删卷或重置数据。

## 2026-12-17 游客保存与分享 Web 发布

[生产入口](https://qqmap.app/) 对应 `dpl_AtEtJVprFWaFsnxHbZY9qcddd4fn`，区域 iad1。仅 Web 变更。保留生产数据库、容器、网关与资源配置。预览与主域复查见[验证记录](../../../roadbook-web/docs/验证文档.md)。如需回退本次 Web 发布，上一版本为 `dpl_3a5B1yBPQrCz5ipyGXyNa3MqSwsk`，保留已保存的云端路线和分享。

## 2026-12-17 生产内存调整

- 三个生产容器的上限合计 3 GiB。PostgreSQL 1536 MiB，后端 1024 MiB，Redis 512 MiB。另计共享网关、操作系统和 Docker。Redis 的 maxmemory 为 256 MiB，保留 noeviction 和 AOF。ROUTE_CACHE_MIB 为 192，按共享路段正文统计，1024 段、每段 512 KiB 和 30 分钟有效期均保持不变。仍需监测 Redis 实际内存与写入失败。
- 镜像 `sha256:636a302cc59a028d4852d53411937bb949962763de3b8d5f8d640c4770783375`。沿用下方两个 Compose 文件。数据库在线调高限制，保留容器。Redis 复用原卷，和后端一起重建。预发改为[按需启动](../预览环境执行单.md)。
- 本次调整前的主配置和镜像覆盖文件分别在主机 `/opt/roadbook/capacity-20261217-01/production.before` 和 `production-image.before`。回退前检查后续发布差异、Redis 使用量和 PostgreSQL 当前内存，确认可缩容后再还原两份配置、重建 Redis 和后端并调回数据库限额。保留生产卷。

## 2026-12-17 云端路线与分享路段缓存

- [云端入口](https://qqmap.app/?cloud=1) 已核对指向 `dpl_3a5B1yBPQrCz5ipyGXyNa3MqSwsk`，沿用原生产 iad1。sin1 候选连接上海时多次超时，未切主域。预览与生产共用的 HTTPS 网关只为路线接口放宽请求正文至 4,000,000 字节，身份接口仍为 12 KiB。内部路段入口需服务端网关凭据。
- 生产后端镜像摘要为 `sha256:f03c4823a2a00c1cdea018978292a88d26b957fe2f42044937952d01fe1771c2`，在原生产镜像上只替换应用模块和路线模块。主机 /opt/roadbook/production 下重建时沿用原项目和环境配置，依次指定 `-f compose.production.yml -f compose.route-cache.yml`。后者固定已发布镜像。仅更新后端，数据库和 Redis 容器未替换。
- 生产加密备份 `roadbook-20261217T135557Z-3670773.dump.gpg` 已核对目录与摘要。结构所有者无数据库 CREATE 权限，由管理员在同一事务创建 planning 和 platform 并指定原结构所有者，再切换到所有者执行余下建表及授权。未新增常驻数据库建库或建 schema 权限。四张规划表与幂等表均归原结构所有者。没有导入数据、重建身份表或执行物理删除。
- 回退时先将 Web 恢复至 `dpl_9kEi7uYTSACwzDJN3cz8FZbTFMoo`，再用原 Compose 文件重建旧版后端。主机受限目录 `/var/lib/roadbook/production/releases/route-cache-20261217-01` 留有原配置和仅放行预览路线的网关副本。恢复网关前检查后续变更，先做语法校验，再保留挂载文件原位写入并重载。保留增量结构和所有已保存路线。见[验证记录](../../docs/验证文档.md)。

## 2026-12-15 生产监控启用

上海主机已启用 roadbook-monitor.timer，生产认证网关增加脱敏访问日志。飞书应用仅向所有者单聊推送。检查周期、告警阈值、日志轮转、回退与覆盖边界见[监控说明](monitor/README.md)。

## 2026-12-15 Google 登录上线补充

最终 Web 版本 `dpl_RtGfDnusZCWZSxaABRjyFmmtqym9` 已关联正式域名，包含脚本加载自动重试。

本节优先于下方首次部署记录。生产后端镜像 `roadbook-backend@sha256:b7751d7a881297a321cc6c1d7412a8172165d47521aafa7a617eb1fa84923fc1` 已启用 Google。邮箱、地图策略及数据卷不变。旧版 `dpl_7cgxdLwDqEFyQKcYCu8mZK3Zi4fb` 不提供公钥中继。首次提供中继的 Web 版本为 `dpl_2r1KHz2dYuySagJqoZJzSAHH6Qy9`。

- 上海无法直连 Google 公钥服务。Vercel Production 使用独立的 GOOGLE_CERTIFICATE_SIGNING_KEY，仅用于给固定 Google PEM 端点返回的证书集和到期时间签名，值为 Base64 编码的 Ed25519 PKCS8 DER。上海保存相应的 GOOGLE_CERTIFICATE_VERIFY_KEY 公钥和 GOOGLE_CLIENT_ID。Google OAuth 不需要 Client Secret。预览配置未改。
- 中继入口固定为 https://qqmap.app/api/identity/google-certificates ，只提供公钥材料，不接受登录令牌、用户指定地址或认证判断。禁止在登录服务中接受客户端自带的验签公钥。使用 CDNs 或请求日志时不得记录用户令牌和 Cookie。
- 证书按实例、按需缓存，扣除上游 Age 和已过去的时间，最迟在上游有效期、证书有效期或六小时中最早者刷新。中继不可用且缓存到期时拒绝 Google 验签，保留邮箱能力。浏览器还须能连接 Google 官方登录组件。更换域名需同步更新后端固定地址、OAuth JavaScript 来源和 AUTH_ORIGIN。
- 修改中继签名密钥须同步部署对应验签公钥。Vercel 敏感变量不出现在仓库。仅回退 Web 界面时使用上述带中继的版本。若完整回退，先核对当前线上版本和后续配置改动，授权后使用服务器 /var/lib/roadbook/production/google-20261215/rollback.sh 恢复此前后端和配置，重载网关，再回退 Web。回退脚本已校验语法，未实际回退。

## 首次部署记录

2026-12-15 完成首次部署。访问入口为 [qqmap.app](https://qqmap.app/)，www 跳转主域。未设置邀请名单或人数上限。生产身份库从空库建立，未导入预览账户或本机路线。生产和预览共享主机与 HTTPS 网关，仍有单机故障风险。

## 版本与隔离

- Vercel 项目 roadbook-web 从用户发布的 `dpl_7n7Nio3aB8SrEijRAKyAe5rUzF2B` 重新部署到 `dpl_7cgxdLwDqEFyQKcYCu8mZK3Zi4fb`。仅在 Production 新增 AUTH_BACKEND_URL、AUTH_GATEWAY_KEY、SUPPLIER_BACKEND_URL、SUPPLIER_GATEWAY_KEY，两个网关密钥以敏感变量保存。两类转发共用上海 IP 的 HTTPS 根地址。
- 后端基于提交 `1a8cf63`，镜像摘要 `sha256:8bca813d973422222a90477241f64344f794c808babd975dc48a16ac6faef1d8`。生产 Compose 项目为 roadbook-production，执行目录为 /opt/roadbook/production，受限配置在 /etc/roadbook/production。禁止把运行配置、生成的网关配置、备份或口令放入版本库。
- PostgreSQL 17、Redis 7.4 各有独立实例和卷，只接入生产内部网络。后台另接入出口和生产网关网络，三个容器均未映射宿主机端口。应用、数据库、Redis 的内存上限依次为 512、1024、256 MiB。预览资源上限未改，不能将空载余量当作峰值保障。
- 数据库 roadbook_production 使用独立管理角色 roadbook_prod_admin、不可登录的结构角色 roadbook_prod_owner、运行角色 roadbook_prod_runtime。仅在确认空库后切换结构身份执行当前 baseline.sql，撤回临时建 schema 权限。管理员在六表初始化后执行 privileges.sql 并核对 verify.sql。日常发版不得重跑初始化。
- AUTH_ORIGIN 精确绑定 https://qqmap.app。复用阿里云发信账户，生产使用当前版本默认全站每日 200 封预算，按 UTC 日预留，北京时间 08:00 切日。保留防刷，关闭 Google。地图额度策略为空，供应商就绪仍为 503，生产容器健康检查在明确空策略时仅检测身份链路。启用地图服务前另行确认费用与策略，恢复双探针。

## 网关维护与回退

1. 既有网关在 /opt/roadbook/preview/gateway，续期仍由 roadbook-preview-certbot.timer 和原网关容器处理。现网 Compose 已合入生产网络。若从原始模板重建，应将 compose.preview-gateway.yml 与 compose.gateway.override.yml 合并，先验证网络。单独应用旧模板会断开生产入口。
2. 在生产执行目录以 umask 077 生成配置。render-gateway.py 从两端运行容器取得四个路由前缀并检查冲突，配合上级的 nginx.shared-ip.conf.example 生成 gateway.conf。前缀只用于分流，后端校验完整凭据。密钥轮换、容器名称变化须同步更新分流。不要打印生成文件。
3. 网关使用单文件绑定。预验 Nginx 配置通过后保留原文件和挂载点，写入现网 nginx.conf，执行 nginx -t，成功再平滑重载。验收两端 context、session、邮箱发码与验证、Google、退出和来源隔离。确认白名单以外的认证路径不转发。避免将旧预览专用 nginx.conf 或旧续期配置覆盖到现网。
4. 上线前配置副本位于 /var/lib/roadbook/production/rollback。仅在授权回退时使用。回退到旧 Vercel 版本或预览专用网关会再次中断正式登录，应先评估影响。rollback-gateway.sh 只恢复入口配置和 Compose 文件，未断开当前网络。保留生产卷和备份，不覆盖数据库。

## 备份与演练

- systemd 服务与定时器名为 roadbook-production-backup。每天北京时间 03:15 执行 backup.sh，使用自定义格式数据库转储、AES256 加密、解析与 SHA-256 校验。检查定时器下次触发时间、上次服务结果和最新备份年龄。首次人工触发成功。
- 备份位于 /var/lib/roadbook/production/backups，口令单独置于受限配置目录。当前不自动清理备份。需观察磁盘用量，后续确定保留策略和异地保存。数据库转储不包含 Redis、角色口令、身份加密材料或浏览器路线，整机丢失时本机副本也可能同时丢失。
- 本次隔离恢复通过。drill.sh 接受单个备份文件名，使用无网络、内存盘临时实例。先校验归档，再核对结构、权限、行数，验证旧会话和挑战失效流程及写入回滚。演练盘为 192 MiB，随数据增长需重新评估容量。真实恢复需另行批准并核对删除记录、撤权和发送预算。首次演练时业务表为空，未验证真实用户数据恢复。

详见[验证记录](../../docs/验证文档.md)。
