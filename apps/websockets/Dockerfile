FROM oven/bun:1.4 AS base
WORKDIR /app

# Required by Prisma & Neon TLS
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Workspace manifests first for fast cached installs
COPY package.json bun.lock ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/websockets/package.json ./apps/websockets/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json
COPY packages/db/package.json ./packages/db/package.json

RUN bun install --frozen-lockfile

# Shared db package + Linux Prisma Client
COPY packages/db ./packages/db
RUN bun --cwd packages/db run generate

# Copy WebSockets server source
COPY apps/websockets ./apps/websockets

EXPOSE 3002

CMD ["bun", "run", "apps/websockets/index.ts"]
