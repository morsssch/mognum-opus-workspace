# syntax=docker/dockerfile:1
FROM node:24-bookworm@sha256:49f7adaf9f1574bc45c20ea317139b39a59d7e758d0e93745e112fd85cb42623 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm test && npm run test:mcp-client

FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=4780 BIND=0.0.0.0 DB_PATH=/data/workspace.sqlite
COPY --from=build --chown=node:node /app/dist/client ./dist/client
COPY --from=build --chown=node:node /app/server.mjs ./
COPY --from=build --chown=node:node /app/lib ./lib
COPY --from=build --chown=node:node /app/landing ./landing
COPY --from=build --chown=node:node /app/ops/backup.mjs ./ops/backup.mjs
COPY --from=build --chown=node:node /app/ops/lab-worker.mjs ./ops/lab-worker.mjs
COPY --from=build --chown=node:node /app/ops/copy-lab-to-github.mjs ./ops/copy-lab-to-github.mjs
COPY --from=build --chown=node:node /app/src/shared/lib/task-prompts.mjs ./src/shared/lib/task-prompts.mjs
COPY --from=build --chown=node:node /app/docs/ДЛЯ-АГЕНТА.md ./docs/
COPY --from=build --chown=node:node /app/templates/game/AGENTS.md ./templates/game/
USER node
EXPOSE 4780
CMD ["node","server.mjs"]
