# Shelfkeeper: one Node process serving the API and the built web app. Data (SQLite, photos) lives
# in the /data volume. The TypeScript runs from source with Node's type stripping.
FROM node:22-slim AS build
# better-sqlite3 compiles from source when there's no prebuilt binary for this Node and platform.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
# The Claude Code CLI, for SHELFKEEPER_READ_WITH=claude-code (photos read on a Claude plan). Pinned,
# and it never updates itself: a new version comes with a new image.
ARG CLAUDE_CODE_VERSION=2.1.353
RUN npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} && npm cache clean --force && claude --version
ENV NODE_ENV=production \
    HOME=/tmp \
    CLAUDE_CONFIG_DIR=/data/claude \
    DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    SHELFKEEPER_DATA=/data \
    SHELFKEEPER_HOST=0.0.0.0 \
    SHELFKEEPER_PORT=4323 \
    SHELFKEEPER_WEB_DIR=/app/apps/web/dist
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/apps/server ./apps/server
COPY --from=build /app/apps/web/package.json ./apps/web/
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY LICENSE README.md ./
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 4323
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:4323/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
WORKDIR /app/apps/server
CMD ["node", "src/main.ts"]
