# ---- Stage 1: Install full deps for backend + db and generate Prisma Client ----
FROM oven/bun:1.4.2-slim AS deps-build
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Copy root lockfile + all workspace manifests required by --frozen-lockfile
COPY package.json bun.lock ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/websockets/package.json ./apps/websockets/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/ui/package.json ./packages/ui/package.json
COPY packages/eslint-config/package.json ./packages/eslint-config/package.json
COPY packages/typescript-config/package.json ./packages/typescript-config/package.json

RUN bun install --frozen-lockfile --filter backend --filter db

COPY packages/db ./packages/db
RUN bun --cwd packages/db run generate

# ---- Stage 2: Install ONLY production dependencies for backend + db ----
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

RUN bun install --frozen-lockfile --production --filter backend --filter db

# ---- Stage 3: Final non-root runtime image ----
FROM oven/bun:1.4.2-slim AS runner
WORKDIR /app

# Prisma engine and TLS to Neon PostgreSQL require OpenSSL + CA certs at runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Copy production node_modules, then overlay generated Prisma Client from Stage 1
COPY --from=deps-prod --chown=bun:bun /app/node_modules ./node_modules
COPY --from=deps-build --chown=bun:bun /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=deps-build --chown=bun:bun /app/node_modules/@prisma/client ./node_modules/@prisma/client

# Copy workspace manifests, shared db package, and backend source
COPY --chown=bun:bun package.json ./package.json
COPY --chown=bun:bun packages/db ./packages/db
COPY --chown=bun:bun apps/backend ./apps/backend

USER bun
EXPOSE 3001

CMD ["bun", "run", "apps/backend/index.ts"]
