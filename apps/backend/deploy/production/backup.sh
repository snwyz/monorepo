#!/usr/bin/env bash
# 只读取生产数据库；备份不含角色登录口令，恢复需另行配置运行凭据。
set -euo pipefail
umask 077
cd /var/lib/roadbook/production/backups
exec 9>/var/lib/roadbook/production/backup.lock
flock -n 9
pass=/etc/roadbook/production/backup-passphrase
file="roadbook-$(date -u +%Y%m%dT%H%M%SZ)-$$.dump.gpg"
encrypt(){ gpg --batch --no-symkey-cache --pinentry-mode loopback --passphrase-file "$pass" --symmetric --cipher-algo AES256 --output "$1.partial"; }
decrypt(){ gpg --batch --no-symkey-cache --pinentry-mode loopback --passphrase-file "$pass" --quiet --decrypt "$1"; }
docker exec roadbook-production-postgres-1 pg_dump -Fc --no-owner --no-acl -U roadbook_prod_admin -d roadbook_production | encrypt "$file"
decrypt "$file.partial" | docker exec -i roadbook-production-postgres-1 pg_restore --list >/dev/null
mv "$file.partial" "$file"
sha256sum "$file" > "$file.sha256"
sha256sum --check "$file.sha256"
