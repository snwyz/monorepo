#!/usr/bin/env bash
# PGHOST/PGDATABASE/PGUSER/PGPASSFILE 由受限配置注入；脚本不读取环境文件。
set -euo pipefail
umask 077
: "${PGDATABASE:?缺少备份数据库}" "${BACKUP_RECIPIENT:?缺少 GPG 接收人}" "${BACKUP_DIRECTORY:?缺少备份目录}"
command -v pg_dump >/dev/null
command -v gpg >/dev/null
mkdir -p "$BACKUP_DIRECTORY"
output="$BACKUP_DIRECTORY/roadbook-$(date -u +%Y%m%dT%H%M%SZ)-$$.dump.gpg"
# 失败留下 .partial 供诊断，不覆盖任何有效副本。
pg_dump --format=custom --no-owner --no-acl | gpg --batch --encrypt --recipient "$BACKUP_RECIPIENT" > "$output.partial"
mv "$output.partial" "$output"
(cd "$BACKUP_DIRECTORY" && sha256sum "$(basename "$output")" > "$(basename "$output").sha256")
printf '%s\n' "本机加密备份完成；独立存储上传及恢复验收尚未完成。" "$output"
