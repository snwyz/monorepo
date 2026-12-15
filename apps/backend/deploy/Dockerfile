# 默认使用本机验收过的 Node 24 镜像摘要；升级时核验并覆盖，从仓库根目录构建。
ARG NODE_IMAGE=node@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205
FROM ${NODE_IMAGE} AS build
WORKDIR /workspace
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/backend/package.json apps/backend/package.json
COPY packages/config/package.json packages/config/package.json
RUN pnpm install --frozen-lockfile --filter backend...
COPY packages/config/*.json packages/config/
COPY apps/backend/tsconfig*.json apps/backend/
COPY apps/backend/src apps/backend/src
RUN pnpm --filter backend build

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001
WORKDIR /workspace/apps/backend
COPY --from=build --chown=node:node /workspace/node_modules /workspace/node_modules
COPY --from=build --chown=node:node /workspace/apps/backend/node_modules ./node_modules
COPY --from=build --chown=node:node /workspace/apps/backend/dist ./dist
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
