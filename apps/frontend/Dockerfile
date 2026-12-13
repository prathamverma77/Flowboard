# ---- Stage 1: Build static React + Vite bundle ----
FROM oven/bun:1.4.2-slim AS builder
WORKDIR /app

COPY package.json bun.lock ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/websockets/package.json ./apps/websockets/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/ui/package.json ./packages/ui/package.json
COPY packages/eslint-config/package.json ./packages/eslint-config/package.json
COPY packages/typescript-config/package.json ./packages/typescript-config/package.json

RUN bun install --frozen-lockfile --filter frontend

COPY apps/frontend ./apps/frontend

# Vite embeds VITE_* values into the compiled JS bundle during build time
ARG VITE_API_URL=http://localhost:3001
ARG VITE_WS_URL=ws://localhost:3002
ARG VITE_GOOGLE_CLIENT_ID=""

ENV VITE_API_URL=$VITE_API_URL
ENV VITE_WS_URL=$VITE_WS_URL
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID

RUN bun run --cwd apps/frontend build

# ---- Stage 2: Serve static bundle via unprivileged Nginx (uid=101, port 8080) ----
FROM nginxinc/nginx-unprivileged:1.27.5-alpine AS runner

# Overwrite default server config directly (no redundant rm needed)
COPY --chown=nginx:nginx apps/frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder --chown=nginx:nginx /app/apps/frontend/dist /usr/share/nginx/html

EXPOSE 8080

CMD ["nginx", "-g", "daemon off;"]
