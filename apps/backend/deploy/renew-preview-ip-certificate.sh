#!/usr/bin/env bash
# 只续期预览 IP 证书；镜像摘要与受限目录在首次部署时固定。
set -euo pipefail
source /etc/roadbook/preview/gateway.env
docker run --rm --name roadbook-preview-certbot-renew \
  --cap-drop ALL --security-opt no-new-privileges:true --memory 256m \
  -v /etc/roadbook/preview/letsencrypt:/etc/letsencrypt \
  -v /var/lib/roadbook/preview/certbot-work:/var/lib/letsencrypt \
  -v /var/log/roadbook-preview-certbot:/var/log/letsencrypt \
  -v /var/lib/roadbook/preview/acme:/var/www/acme \
  "$PREVIEW_CERTBOT_IMAGE" renew --cert-name roadbook-preview-ip --non-interactive --no-random-sleep-on-renew --quiet "$@"
docker exec roadbook-preview-gateway-gateway-1 nginx -t
docker exec roadbook-preview-gateway-gateway-1 nginx -s reload
