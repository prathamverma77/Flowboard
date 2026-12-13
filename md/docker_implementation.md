# FlowBoard Docker Implementation Guide (Zero-to-Production)

> **Who this is for:** You've never used Docker before and want to understand **every "why"**—not just copy-paste commands.  
> **Goal:** Package `frontend`, `backend`, `websockets`, and `redis` into identical, reproducible containers so **local == production**, and boot the whole FlowBoard stack with one command: `docker compose up --build`.

---

## Table of Contents
1. [Docker From Zero (5-Minute Mental Model)](#1-docker-from-zero-5-minute-mental-model)
2. [The #1 Docker Rule for FlowBoard (`localhost` vs Service Names)](#2-the-1-docker-rule-for-flowboard-localhost-vs-service-names)
3. [File Map (What We Create & Why)](#3-file-map-what-we-create--why)
4. [Step 1 — Root `.dockerignore`](#step-1--root-dockerignore)
5. [Step 2 — Backend `Dockerfile` (`apps/backend/Dockerfile`)](#step-2--backend-dockerfile-appsbackenddockerfile)
6. [Step 3 — WebSockets `Dockerfile` (`apps/websockets/Dockerfile`)](#step-3--websockets-dockerfile-appswebsocketsdockerfile)
7. [Step 4 — Frontend Nginx Config + Multi-Stage `Dockerfile`](#step-4--frontend-nginx-config--multi-stage-dockerfile)
8. [Step 5 — `docker-compose.yml` & `.env.docker.example`](#step-5--docker-composeyml--envdockerexample)
9. [Step 6 — Running, Inspecting & Debugging on Windows](#step-6--running-inspecting--debugging-on-windows)

---

## 1. Docker From Zero (5-Minute Mental Model)

Think of Docker using concepts you already know from programming:

| Docker Term | Programming Analogy | What It Actually Is in FlowBoard |
| :--- | :--- | :--- |
| **`Dockerfile`** | Source code / Recipe | A text file listing exact steps: *"Start from Bun Linux, copy `package.json`, run `bun install`, run `index.ts`."* |
| **Image** | Compiled Class / Blueprint | Read-only snapshot built from a `Dockerfile` (OS + Bun + your code + dependencies). Built once, runs identically on Windows, Mac, or an AWS/Railway Linux server. |
| **Container** | Running Object Instance (`new Server()`) | A live, isolated Linux process started from an Image. You can start, stop, delete, or even run 2 containers from the same Image. |
| **Volume** | External Hard Drive | Containers are **ephemeral** (if you delete a container, files created inside it vanish). A Volume persists data (like Redis snapshots) on your machine across restarts. |
| **Docker Network** | Private Virtual LAN | A mini private Wi-Fi created by Docker Compose so `backend` can talk to `websockets` or `redis` securely without exposing internal ports publicly. |
| **`docker-compose.yml`** | Orchestra Conductor | Starts **all** your containers together (`redis`, `websockets`, `backend`, `frontend`), wires their env vars, networks, and startup order in one file. |

### Why Docker Solves "Works on My Machine"
Without Docker, your backend runs on **Windows + your local Bun version + your local OpenSSL/tools**, while production servers run **Linux**. With Docker, even on Windows, your code runs inside the **exact same Linux + Bun + OpenSSL container** that production runs.

### Why Layer Caching Matters in Every `Dockerfile`
Docker caches every line (`RUN`, `COPY`) as a **layer**. If line 4 didn't change, Docker skips re-running it—**unless an earlier line changed**.
- **Bad order:** `COPY . .` then `RUN bun install` ➔ Every time you edit 1 line in `issue.ts`, Docker invalidates the cache and re-downloads all `node_modules` from scratch!
- **Smart order (used below):** `COPY package.json bun.lock` first ➔ `RUN bun install` ➔ *then* `COPY . .`. Now editing code rebuilds in ~2 seconds!

---

## 2. The #1 Docker Rule for FlowBoard (`localhost` vs Service Names)

Inside Docker, **every container has its own `localhost` (`127.0.0.1`)**.

If `backend` tries to call `http://localhost:3002`, it is calling **itself** (port 3002 inside the backend container—where nothing is listening!), NOT the `websockets` container!

```mermaid
flowchart LR
    Browser["Your Browser (Windows Host)"]
    FE["frontend container (:80 -> host :5173)"]
    API["backend container (:3001 -> host :3001)"]
    WS["websockets container (:3002 -> host :3002)"]
    Redis["redis container (:6379)"]
    Neon[("Neon PostgreSQL (Cloud)")]

    Browser -->|"http://localhost:5173"| FE
    Browser -->|"http://localhost:3001 (VITE_API_URL)"| API
    Browser <-->|"ws://localhost:3002 (VITE_WS_URL)"| WS
    API -->|"http://websockets:3002 (WS_INTERNAL_URL)"| WS
    API -->|"redis://redis:6379 (REDIS_URL)"| Redis
    API -->|"DATABASE_URL (Internet)"| Neon
    WS -->|"DATABASE_URL (Internet)"| Neon
```

**Remember this golden rule:**
1. **Browser ➔ Backend / WS:** Uses `http://localhost:3001` and `ws://localhost:3002` (because **your browser** runs on Windows, outside Docker!).
2. **Backend ➔ WS / Redis:** Uses Docker **service names**: `http://websockets:3002` and `redis://redis:6379` (because both live inside Docker's private network!).

---

## 3. File Map (What We Create & Why)

```text
FlowBoard/                              # Repo root (used as build context for monorepo!)
├── .dockerignore                       [CREATE] Keeps Windows node_modules & .env out of Docker
├── docker-compose.yml                  [CREATE] Boots redis + websockets + backend + frontend together
├── .env.docker.example                 [CREATE] Safe template for Docker secrets (DB, JWT, SMTP)
└── apps/
    ├── backend/
    │   └── Dockerfile                  [CREATE] Bun Linux image + Prisma generate + REST API :3001
    ├── websockets/
    │   └── Dockerfile                  [CREATE] Bun Linux image + Prisma generate + WS Server :3002
    └── frontend/
        ├── nginx.conf                  [CREATE] Serves Vite SPA + handles React Router refresh fallback
        └── Dockerfile                  [CREATE] Multi-stage: Bun builds dist/ -> tiny Nginx serves it
```

> **Why is `context: .` (root) used for `backend` and `websockets`?**  
> Because FlowBoard is a **Bun workspace monorepo**. Both `apps/backend` and `apps/websockets` import `"db"` (`packages/db/index.ts`), and all dependencies lock in root `bun.lock`. If Docker only looked inside `apps/backend`, it wouldn't see `packages/db`!

---

## Step 1 — Root `.dockerignore`

**Path:** `.dockerignore` (at repo root)

**Why:**
1. **Speed:** Without `.dockerignore`, Docker copies your huge Windows `node_modules/` (~hundreds of MBs) into the Linux build context on every build.
2. **OS Compatibility:** Windows native binaries (like `bcrypt` or `@prisma/client` Windows engines) **crash on Linux**. Ignoring `node_modules` forces `bun install` inside Linux to fetch clean Linux binaries.
3. **Security:** Never bake your local `.env` secrets into a Docker image (secrets should be injected at runtime via `docker-compose.yml` or cloud env vars).

```dockerignore
# Git & Docs
.git
.gitignore
md
README.md

# Dependencies & Build caches (Linux container will install its own!)
node_modules
**/node_modules
.turbo
**/.turbo
dist
**/dist
.vite

# Never copy local .env secrets into images!
.env
.env.*
**/.env
**/.env.*

# Editor & OS junk
.vscode
.idea
.DS_Store
Thumbs.db
*.log
```

---

## Step 2 — Backend `Dockerfile` (`apps/backend/Dockerfile`)

**Path:** `apps/backend/Dockerfile`

**Why each section exists:**
- `FROM oven/bun:1.4`: Uses the official **Debian-based** Bun image matching your local Bun (`1.4.2`). *(Debian is preferred over Alpine here because Prisma and `bcrypt` work smoothly with glibc/OpenSSL without extra C++ build headaches.)*
- `apt-get install -y openssl ca-certificates`: Prisma's query engine & Neon SSL connections require `openssl` and CA certificates in Linux containers.
- Copying all workspace `package.json` files + `bun.lock` **first**: Lets Docker cache `bun install --frozen-lockfile` so code edits don't trigger slow re-installs.
- `bunx prisma generate` inside `packages/db`: Generates the Linux `@prisma/client` inside `node_modules/.prisma/client`.
- `CMD ["bun", "run", "apps/backend/index.ts"]`: Starts Express directly on Bun without `--watch` (no file-watching overhead in containers).

```dockerfile
# Stage 1: Official Debian-based Bun image matching local Bun v1.4.x
FROM oven/bun:1.4 AS base
WORKDIR /app

# Prisma & TLS connections to Neon PostgreSQL require openssl + ca-certificates
RUN apt-get update && apt-get install -y --no-install-recommends \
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
```

---

## Step 3 — WebSockets `Dockerfile` (`apps/websockets/Dockerfile`)

**Path:** `apps/websockets/Dockerfile`

**Why:**
- Mirrors the backend monorepo pattern because `apps/websockets/src/auth.ts` also imports `"db"` (`prisma.user.findUnique` & `prisma.membership.findUnique`).
- Exposes port `3002` for both client WebSocket upgrades and `apps/backend`'s `POST /internal/broadcast` pushes.

```dockerfile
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
```

---

## Step 4 — Frontend Nginx Config + Multi-Stage `Dockerfile`

### Why Multi-Stage Build for Frontend?
In development, Vite runs a dev server (`bun run dev`). In Docker/production, you **don't** run Vite dev server—you compile React + Tailwind into static HTML/CSS/JS files (`dist/`) and serve them with **Nginx** (ultra-fast web server):
- **Stage 1 (`builder`):** Uses `oven/bun:1.4` to install packages and run `vite build` (~500 MB image).
- **Stage 2 (`runner`):** Uses `nginx:alpine` (~45 MB image!) and copies **only** the compiled `dist/` folder from Stage 1—leaving Bun, TypeScript, and `node_modules` behind!

### Why `nginx.conf` is Mandatory for React Router
If a user visits `http://localhost:5173/orgs` and presses **Refresh (F5)**, Nginx looks for a literal file `/usr/share/nginx/html/orgs`—which doesn't exist in an SPA! `try_files $uri $uri/ /index.html;` tells Nginx: *"If the file isn't found, serve `index.html` so React Router handles the route."*

### CREATE: `apps/frontend/nginx.conf`

```nginx
server {
    listen 80;
    server_name _;

    root /usr/share/nginx/html;
    index index.html;

    # Enable gzip compression for fast JS/CSS delivery
    gzip on;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml;

    # Cache static hashed Vite assets aggressively
    location /assets/ {
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    # SPA fallback: route all unknown paths to index.html for React Router
    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

### CREATE: `apps/frontend/Dockerfile`

> **Crucial Vite Rule (`ARG` vs `ENV`):** Vite embeds `import.meta.env.VITE_*` directly into JavaScript **during `vite build`**, NOT when the container starts! That's why `VITE_API_URL`, `VITE_WS_URL`, and `VITE_GOOGLE_CLIENT_ID` are passed as build `ARG`s in Stage 1.

```dockerfile
# ---- Stage 1: Build static React bundle ----
FROM oven/bun:1.4 AS builder
WORKDIR /app

COPY package.json bun.lock ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/websockets/package.json ./apps/websockets/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json
COPY packages/db/package.json ./packages/db/package.json

RUN bun install --frozen-lockfile

COPY apps/frontend ./apps/frontend

# Build-time Vite variables (baked into JS bundle)
ARG VITE_API_URL=http://localhost:3001
ARG VITE_WS_URL=ws://localhost:3002
ARG VITE_GOOGLE_CLIENT_ID=""

ENV VITE_API_URL=$VITE_API_URL
ENV VITE_WS_URL=$VITE_WS_URL
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID

RUN bun --cwd apps/frontend run build

# ---- Stage 2: Serve static files via tiny Nginx image ----
FROM nginx:1.27-alpine AS runner

# Remove default Nginx site config and add our SPA config
RUN rm /etc/nginx/conf.d/default.conf
COPY apps/frontend/nginx.conf /etc/nginx/conf.d/default.conf

# Copy only the compiled dist/ folder from Stage 1
COPY --from=builder /app/apps/frontend/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
```

---

## Step 5 — `docker-compose.yml` & `.env.docker.example`

### CREATE: `.env.docker.example` (at repo root)

**Why:** Keeps secrets out of `docker-compose.yml` (which you commit to Git). Copy this file to `.env.docker` locally (and make sure `.env.docker` stays gitignored—`.env.*` is already ignored in your `.gitignore`!).

```env
# PostgreSQL (your Neon connection string)
DATABASE_URL=postgresql://user:password@ep-example.neon.tech/neondb?sslmode=require

# Shared Security Secrets (keep matching!)
JWT_SECRET=flowboard_dev_access_secret_change_in_prod_min_32_chars
REFRESH_SECRET=flowboard_dev_refresh_secret_change_in_prod_min_32_chars
INTERNAL_WS_SECRET=flowboard_internal_ws_secret_dev_123

# Optional SMTP (leave blank to log OTP/emails to container logs)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
EMAIL_FROM=

# Optional Google OAuth
GOOGLE_CLIENT_ID=
```

### CREATE: `docker-compose.yml` (at repo root)

**Why each block matters:**
- **`redis`:** Runs official `redis:7-alpine` with `--appendonly yes` (persists data to `redis_data` volume) and a `redis-cli ping` healthcheck. Ready for our upcoming Redis caching, rate limiting, and WS Pub/Sub upgrade!
- **`websockets`:** Has a `healthcheck` hitting `GET http://localhost:3002/health` (built into your Phase 5 `internalHandler.ts`!).
- **`backend`:** Uses `depends_on` with `condition: service_healthy` so it waits until `redis` and `websockets` are actually ready before booting! Injects `WS_INTERNAL_URL: http://websockets:3002` (Docker service name, **not** `localhost`!).
- **`frontend`:** Maps host port `5173` ➔ Nginx container port `80` (`"5173:80"`), so you still open `http://localhost:5173` in your browser and CORS (`FRONTEND_URL: http://localhost:5173`) works seamlessly!

```yaml
services:
  redis:
    image: redis:7-alpine
    container_name: flowboard-redis
    restart: unless-stopped
    command: redis-server --appendonly yes
    ports:
      - "6379:6379"
    volumes:
      - redis_data:/data
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      timeout: 3s
      retries: 5

  websockets:
    build:
      context: .
      dockerfile: apps/websockets/Dockerfile
    container_name: flowboard-websockets
    restart: unless-stopped
    ports:
      - "3002:3002"
    env_file:
      - .env.docker
    environment:
      NODE_ENV: production
      WS_PORT: 3002
    healthcheck:
      test: ["CMD", "bun", "-e", "fetch('http://127.0.0.1:3002/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 10s

  backend:
    build:
      context: .
      dockerfile: apps/backend/Dockerfile
    container_name: flowboard-backend
    restart: unless-stopped
    ports:
      - "3001:3001"
    env_file:
      - .env.docker
    environment:
      NODE_ENV: production
      PORT: 3001
      FRONTEND_URL: http://localhost:5173
      # Container-to-container URLs use Docker service names!
      WS_INTERNAL_URL: http://websockets:3002
      REDIS_URL: redis://redis:6379
    depends_on:
      redis:
        condition: service_healthy
      websockets:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "bun", "-e", "fetch('http://127.0.0.1:3001/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 10s

  frontend:
    build:
      context: .
      dockerfile: apps/frontend/Dockerfile
      args:
        VITE_API_URL: http://localhost:3001
        VITE_WS_URL: ws://localhost:3002
        VITE_GOOGLE_CLIENT_ID: ""
    container_name: flowboard-frontend
    restart: unless-stopped
    ports:
      - "5173:80"
    depends_on:
      backend:
        condition: service_healthy

volumes:
  redis_data:
```

> **Wait—check `NODE_ENV: production` Cookie Rule!**  
> Look closely at [apps/backend/src/lib/tokens.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/tokens.ts#L40-L46):  
> `secure: env.IS_PROD` sets the refresh cookie as `Secure` when `NODE_ENV=production`. Browsers **allow** `Secure` cookies over `http://localhost` on Chrome/Edge, OR if testing over plain local HTTP (`http://127.0.0.1` or another local host) causes cookie issues, set `NODE_ENV: development` in `docker-compose.yml` for local testing and `NODE_ENV: production` when deployed behind HTTPS!

---

## Step 6 — Running, Inspecting & Debugging on Windows

### 1. First-Time Setup
1. Install **Docker Desktop for Windows** (enable WSL 2 backend during install) and make sure Docker Desktop is open and running.
2. Copy `.env.docker.example` ➔ `.env.docker` and paste your Neon `DATABASE_URL` and secrets.
3. Make sure your old local `bun run dev` terminals are **stopped** (so ports `3001`, `3002`, and `5173` aren't already in use!).

### 2. Essential Docker Cheat Sheet

```powershell
# Build all images & start all 4 containers (run from FlowBoard root)
docker compose up --build

# Run in background (detached mode) so your terminal stays free
docker compose up --build -d

# Check status & health of every container
docker compose ps

# Watch live logs from all services (or just one service)
docker compose logs -f
docker compose logs -f backend
docker compose logs -f websockets

# Rebuild & restart ONLY one service after you edit its code
docker compose up --build -d backend

# Open a Redis shell inside the running Redis container!
docker exec -it flowboard-redis redis-cli

# Stop and remove containers (keeps redis_data volume)
docker compose down

# Stop containers AND delete volumes (fresh reset)
docker compose down -v
```

### 3. Common Beginner Errors & Instant Fixes
- **"Bind for 0.0.0.0:3001 failed: port is already allocated"**  
  ➔ Your old `bun run dev` terminal is still running on `3001`/`3002`/`5173`. Press `Ctrl+C` in those terminals first.
- **"Can't reach database server" or Prisma errors on startup**  
  ➔ Check `DATABASE_URL` in `.env.docker` (no extra quotes or trailing spaces).
- **"Changes I made in `issue.ts` didn't show up in Docker!"**  
  ➔ Docker images are snapshots; after editing code, run `docker compose up --build -d backend` so it copies the new code into the container. *(Later, if you want live-reloading inside Docker dev mode, you can mount `volumes:`—for production-like parity, `--build` is cleaner.)*
- **Check where OTP emails go when `SMTP_USER` is empty:**  
  ➔ Run `docker compose logs -f backend` to read the console fallback OTP!
