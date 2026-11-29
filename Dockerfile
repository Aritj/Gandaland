# Gandaland: one container serving the game client and the game server on one port.
#
#   docker build -t gandaland .
#   docker run -p 3000:3000 -e ACCESS_PASSWORD=change-me gandaland
#
# or `docker compose up -d --build` (see docker-compose.yml). Hosting guide: docs/hosting.md.

ARG NODE_IMAGE=node:24-alpine

# Workspace manifests only, so dependency installs are cached until a package.json changes.
FROM ${NODE_IMAGE} AS base
RUN npm install -g pnpm@10.34.9
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/engine/package.json packages/engine/
COPY packages/client-kit/package.json packages/client-kit/
COPY packages/client/package.json packages/client/
COPY packages/server/package.json packages/server/
COPY packages/modes/lava-arena/package.json packages/modes/lava-arena/
COPY packages/modes/sandbox/package.json packages/modes/sandbox/

# Build the client (static files) and the server bundle.
FROM base AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# Only what the server bundle loads at runtime (its npm dependencies).
FROM base AS prod-deps
RUN pnpm install --frozen-lockfile --prod --filter @gandaland/server...

FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/packages/server/node_modules ./packages/server/node_modules
COPY --from=build /app/packages/server/dist ./packages/server/dist
COPY --from=build /app/packages/client/dist ./packages/client/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "packages/server/dist/index.js"]
