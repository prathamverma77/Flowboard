# Stage 1: Official Debian-based Bun image matching local Bun v1.4.x
FROM oven/bun: 1.4 AS base
WORKDIR /app


# Prisma & TLS connections to Neon PostgreSQL require openssl + ca-certificates
RUN apt-get update && apt-get install -y --no-install-reccomends \
    openssl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*


# Copy root manifests + workspace package.json files FIRST for Docker layer caching
COPY package.json bun.lock ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/websockets/package.json ./apps/websockets/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json
COPY packages/db/package.json ./packages/db/package.json


# Install exact dependencies from bun.lock cleanly inside Linux
RUN bun install --frozen-lockfile


# Copy Prisma schema and generate the Linux Prisma Client
COPY packages/db ./packages/db
RUN bun --cwd packages/db run generate


# Copy backend source code
COPY apps/backend ./apps/backend

# Document which port the container listens on
EXPOSE 3001

# Run production entrypoint (no --watch)
CMD ["bun", "run", "apps/backend/index.ts"]
