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
RUN bun run --cwd packages/db generate

# Stage generated .prisma client (contains index.js) at a stable path for deps-prod
RUN mkdir -p /prisma-gen && \
    for d in /app/node_modules/.bun/@prisma+client*/node_modules/.prisma; do \
      if [ -f "$d/client/index.js" ]; then cp -r "$d" /prisma-gen/.prisma; break; fi; \
    done && \
    test -f /prisma-gen/.prisma/client/index.js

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

COPY --from=deps-build /prisma-gen/.prisma /tmp/.prisma
RUN for d in /app/node_modules/.bun/@prisma+client*/node_modules; do \
      rm -rf "$d/.prisma" && cp -r /tmp/.prisma "$d/.prisma"; \
    done && rm -rf /tmp/.prisma

# ---- Stage 3: Final non-root runtime image ----
FROM oven/bun:1.4.2-slim AS runner
WORKDIR /app

# Prisma engine and TLS to Neon PostgreSQL require OpenSSL + CA certs at runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Copy Bun isolated store + workspace node_modules symlinks
COPY --from=deps-prod --chown=bun:bun /app/node_modules ./node_modules
COPY --from=deps-prod --chown=bun:bun /app/packages/db/node_modules ./packages/db/node_modules
COPY --from=deps-prod --chown=bun:bun /app/apps/backend/node_modules ./apps/backend/node_modules

# Copy workspace manifests, shared db package, and backend source
COPY --chown=bun:bun package.json ./package.json
COPY --chown=bun:bun packages/db ./packages/db
COPY --chown=bun:bun apps/backend ./apps/backend

USER bun
EXPOSE 3001

CMD ["bun", "run", "apps/backend/index.ts"]
