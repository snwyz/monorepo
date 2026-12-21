#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
host="unix://$HOME/.docker/run/docker.sock"
container=roadbook-local-postgres-1
[[ "$(docker --host "$host" inspect --format '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}}' "$container")" == 'roadbook-local postgres' ]]
docker --host "$host" exec -i "$container" psql -X -w -q -U roadbook_admin -d postgres < initialize.sql
