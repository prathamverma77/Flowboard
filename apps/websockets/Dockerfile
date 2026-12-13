# ---- Stage 1: Install deps for websockets + db and generate Prisma Client ----
FROM oven/bun:1.4.2-slim AS deps-build
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package.json bun.lock ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/websockets/package.json ./apps/websockets/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/ui/package.json ./packages/ui/package.json
COPY packages/eslint-config/package.json ./packages/eslint-config/package.json
COPY packages/typescript-config/package.json ./packages/typescript-config/package.json

RUN bun install --frozen-lockfile --filter websockets --filter db

COPY packages/db ./packages/db
RUN bun --cwd packages/db run generate

# ---- Stage 2: Install ONLY production dependencies for websockets + db ----
FROM oven/bun:1.4.2-slim AS deps-prod
WORKDIR /app

COPY package.json bun.lock ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/websockets/package.json ./apps/websockets/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/ui/package.json ./packages/ui/package.json
COPY packages/eslint-config/package.json ./packages/eslint-config/package.json
COPY packages/typescript-config/package.json ./packages/typescript-config/package.json

RUN bun install --frozen-lockfile --production --filter websockets --filter db

# ---- Stage 3: Final non-root runtime image ----
FROM oven/bun:1.4.2-slim AS runner
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY --from=deps-prod --chown=bun:bun /app/node_modules ./node_modules
COPY --from=deps-build --chown=bun:bun /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=deps-build --chown=bun:bun /app/node_modules/@prisma/client ./node_modules/@prisma/client

COPY --chown=bun:bun package.json ./package.json
COPY --chown=bun:bun packages/db ./packages/db
COPY --chown=bun:bun apps/websockets ./apps/websockets

USER bun
EXPOSE 3002

CMD ["bun", "run", "apps/websockets/index.ts"]
