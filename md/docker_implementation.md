# FlowBoard — Docker Implementation Guide

> **Scope:** A complete, production-minded Docker implementation guide for **FlowBoard** tailored for learning Docker cleanly from scratch.  
> **Note:** No repository source files have been altered by this guide. Where small application config improvements are needed (secret length checks, explicit `COOKIE_SECURE`, `0.0.0.0` binding), exact minimal changes are documented clearly for you to apply.

---

## Audit of Current Docker Setup

Based on inspecting the repository (`apps/backend`, `apps/websockets`, `apps/frontend`, `packages/db`, `.dockerignore`, `docker-compose.yml`, `.env.docker.example`), here are the issues found and their exact corrections:

| Existing Issue | Why It Is a Bad Practice | Proposed Correction | Priority | App Code Change? |
| :--- | :--- | :--- | :--- | :--- |
| Syntax typos in `apps/backend/Dockerfile` (`FROM oven/bun: 1.4` and `--no-install-reccomends`) | Fails `docker build` immediately (invalid image reference and unknown `apt-get` flag). | Fix to `FROM oven/bun:1.4.2-slim` and `--no-install-recommends`. | **Critical** | No (Dockerfile only) |
| Floating base tags (`oven/bun:1.4`, `nginx:1.27-alpine`, `redis:7-alpine`) | Floating tags silently pull newer minor/patch versions over time, breaking reproducibility between builds. | Pin exact tested tags: `oven/bun:1.4.2-slim`, `nginxinc/nginx-unprivileged:1.27.5-alpine`, `redis:7.4.0-alpine`. | **High** | No |
| Installing all monorepo dependencies & `devDependencies` (`RUN bun install --frozen-lockfile`) | Pulls React/Vite/ESLint/`@types/*`/`prisma` CLI into backend and WS runtime images, increasing attack surface and image size. | Use multi-stage builds with `--filter=<workspace> --filter=db --frozen-lockfile` for Prisma generation/Vite build, and `--production` for final runtime `node_modules`. Copy all workspace `package.json` files (including `packages/ui`, `packages/eslint-config`, `packages/typescript-config`) so `--frozen-lockfile` resolves cleanly. | **High** | No |
| Containers run as `root` | If a process inside the container is compromised, root inside the container increases host/container escape risk. | Use `USER bun` (`uid=1000`) with `--chown=bun:bun` for backend/WS, and `nginxinc/nginx-unprivileged:1.27.5-alpine` (`uid=101`, port `8080`) for frontend. | **High** | No |
| Hardcoded / predictable secrets in `.env.docker.example` + weak check (`value.length > 0`) in `env.ts` | Copy-pasting example secrets into staging/prod enables JWT forgery; `env.ts` accepts `"a"` or dev placeholders in production. | Use blank/invalid placeholders in `.env.docker.example`, document secure secret generation, and enforce `>= 32` chars + reject known dev placeholders in `env.ts` when `NODE_ENV=production`. | **Critical** | **Yes** (`apps/backend/src/config/env.ts`, `apps/websockets/src/config/env.ts`) |
| Switching `NODE_ENV=development` recommended to fix `Secure` cookies over local HTTP | Turning off `NODE_ENV=production` also enables dev OTP console logging (`mailer.ts`) and disables strict production secret validation (`env.ts`). | Keep `NODE_ENV=production` in Docker and add an explicit, validated `COOKIE_SECURE` env var (`true`/`false`, defaulting to `true` in production, rejected if `false` with `https://` `FRONTEND_URL`). | **Critical** | **Yes** (`apps/backend/src/config/env.ts`, `apps/backend/src/lib/tokens.ts`) |
| `apps/websockets` receives full `env_file` (`.env.docker`) | Violates least privilege—exposes `REFRESH_SECRET`, `SMTP_*`, `GOOGLE_CLIENT_ID`, and `REDIS_URL` to a service that only needs `DATABASE_URL`, `JWT_SECRET`, and `INTERNAL_WS_SECRET`. | Remove `env_file`; pass explicit per-service `environment:` keys using Compose interpolation (`docker compose --env-file .env.docker ...`). | **High** | No |
| Redis port `6379:6379` published to host + all ports bound to `0.0.0.0` | Exposes unauthenticated Redis to external LAN interfaces; local dev ports only need `127.0.0.1` host binding. | Remove `ports:` from `redis` (internal Docker network only via `redis://redis:6379`). Bind local `frontend`, `backend`, and `websockets` ports to `127.0.0.1`. | **High** | No |
| Hardcoded `FRONTEND_URL`, `VITE_API_URL`, `VITE_WS_URL`, `VITE_GOOGLE_CLIENT_ID` in Compose | Requires editing tracked `docker-compose.yml` when deploying or changing domains/ports. | Parameterize via `${VAR:-default}` Compose interpolation backed by `.env.docker`. | **Medium** | No |
| Default `app.listen(port)` / `httpServer.listen(port)` without explicit `"0.0.0.0"` host | Can bind IPv6-only (`::`) in certain container configs or create ambiguity across Node/Bun HTTP servers. | Pass `"0.0.0.0"` explicitly in `apps/backend/index.ts` and `apps/websockets/index.ts`. | **Low** | **Yes** (`apps/backend/index.ts`, `apps/websockets/index.ts`) |
| Unnecessary `container_name` in `docker-compose.yml` | Blocks scaling (`--scale websockets=2`) and causes name collisions across project clones. | Remove all `container_name` lines; let Compose name containers cleanly. | **Low** | No |
| Redundant `rm /etc/nginx/conf.d/default.conf` + missing `index.html` no-cache & `/assets/` `=404` in `nginx.conf` | `COPY` already overwrites `default.conf`; missing `/assets/` chunks currently fall back to `index.html` instead of `404`; cached `index.html` can break deploys. | Remove redundant `rm`; add `try_files $uri =404;` on `/assets/`, `no-cache` on `index.html`, and `gzip_vary`/`gzip_min_length`. | **Medium** | No |
| `.dockerignore` excludes entire `md` folder safely, but misses `*.tsbuildinfo`, `.envrc`, `packages/db/.prisma`, and temp artifacts | Residual TS incremental caches or Prisma artifacts from Windows host could pollute Linux builds. | Refine `.dockerignore` cleanly without hiding workspace manifests, Prisma schema, or `tsconfig.json`. | **Low** | No |

---

## File Map: Files to Edit / Create & Why

Since you already have the initial Docker draft files in the repo, here is the exact map of **every file you are editing or creating** and **why**:

### A. Docker & Environment Files

| File Path | Action | Why It Is Updated / Created |
| :--- | :--- | :--- |
| `.dockerignore` | **EDIT** | Excludes `node_modules`, `.env*`, `dist/`, `*.tsbuildinfo`, and host `.prisma` artifacts so Linux containers stay small, clean, and secret-free. |
| `apps/backend/Dockerfile` | **EDIT** | Fixes `oven/bun: 1.4` & `--no-install-reccomends` typos, switches to pinned `oven/bun:1.4.2-slim`, isolates backend+`db` deps via `--filter`, removes devDependencies in final stage, and runs as non-root `USER bun`. |
| `apps/websockets/Dockerfile` | **EDIT** | Pins `oven/bun:1.4.2-slim`, filters only `websockets`+`db` production deps + generated Prisma Client, and runs as non-root `USER bun`. |
| `apps/frontend/nginx.conf` | **EDIT** | Listens on unprivileged port `8080`, returns `404` for missing `/assets/*` chunks instead of `index.html`, prevents stale caching of `index.html`, and keeps React Router SPA fallback. |
| `apps/frontend/Dockerfile` | **EDIT** | Pins `oven/bun:1.4.2-slim` + `nginxinc/nginx-unprivileged:1.27.5-alpine`, filters `--filter frontend`, removes redundant `rm`, runs non-root (`uid=101`), and accepts build-time `VITE_*` `ARG`s. |
| `.env.docker.example` | **EDIT** | Removes hardcoded predictable secrets (replaced with empty placeholders + secure secret generation command) and adds `COOKIE_SECURE`, `FRONTEND_URL`, `VITE_API_URL`, and `VITE_WS_URL`. |
| `.env.docker` | **CREATE** | Your local gitignored copy of `.env.docker.example` holding real Neon `DATABASE_URL` and generated random secrets. |
| `docker-compose.yml` | **EDIT** | Removes `container_name`, removes Redis host port `6379`, binds app ports to `127.0.0.1`, drops `env_file` from `websockets` in favor of least-privilege per-service `environment:` interpolation, and keeps only genuine `depends_on` rules. |

### B. Minimal Existing Repo / Application Code Changes

| File Path | Action | Why It Is Edited |
| :--- | :--- | :--- |
| `.gitignore` | **EDIT** | Adds `!.env.docker.example` so the `.env.*` ignore rule does not accidentally hide the safe `.env.docker.example` template from Git. |
| `apps/backend/src/config/env.ts` | **EDIT** | Enforces `>= 32`-character non-placeholder secrets in `NODE_ENV=production` and adds an explicit validated `COOKIE_SECURE` boolean so local HTTP Docker testing doesn't require faking `NODE_ENV=development`. |
| `apps/backend/src/lib/tokens.ts` | **EDIT** | Reads `env.COOKIE_SECURE` instead of `env.IS_PROD` for refresh cookie `secure` and `sameSite` attributes. |
| `apps/backend/index.ts` | **EDIT** | Passes `"0.0.0.0"` explicitly to `app.listen(...)` so Express reliably listens on the container's IPv4 network interface. |
| `apps/websockets/src/config/env.ts` | **EDIT** | Enforces the same `>= 32`-character non-placeholder validation on `JWT_SECRET` and `INTERNAL_WS_SECRET` in `NODE_ENV=production`. |
| `apps/websockets/index.ts` | **EDIT** | Passes `"0.0.0.0"` explicitly to `httpServer.listen(...)` so the WS and internal push server accepts traffic across Docker's bridge network. |

---

## 1. Essential Docker Mental Model

Before touching a file, keep these five building blocks clear:

1. **`Dockerfile` (Recipe):** A plain-text script that builds an immutable Linux filesystem containing only one app's runtime, dependencies, and code.
2. **Image (Snapshot):** The compiled output of `docker build`. Built once, runs identically on Windows Docker Desktop or any Linux server.
3. **Container (Running Process):** An isolated running instance of an Image (`docker run` / `docker compose up`). Containers are disposable—anything written inside a container's filesystem disappears when the container is removed.
4. **Volume (Persistent Storage):** A Docker-managed folder outside the container lifecycle (used for Redis AOF persistence so cached/saved data survives container recreations).
5. **Bridge Network (Private LAN):** Created automatically by Docker Compose. Every service on the same Compose network can reach every other service by **service name** (e.g., `http://websockets:3002`, `redis://redis:6379`) without exposing internal ports to your host or LAN.

### Floating Tags vs Exact Version Tags vs Image Digests

| Tag Style | Example | Behavior | When to Use |
| :--- | :--- | :--- | :--- |
| **Floating tag** | `oven/bun:1.4`, `redis:7-alpine` | Points to the latest build matching `1.4.x` or `7.x`. Tomorrow it may silently point to a different binary. | Quick experiments only—avoid for reproducible apps. |
| **Exact version tag** | `oven/bun:1.4.2-slim`, `nginxinc/nginx-unprivileged:1.27.5-alpine`, `redis:7.4.0-alpine` | Pins the exact software version matching your lockfile/runtime (`bun 1.4.2`). | Recommended balance of reproducibility and readability. |
| **Image digest (`@sha256:...`)** | `oven/bun:1.4.2-slim@sha256:...` | Immutable cryptographic hash of exact OS + binary bytes. | Strict production/regulated CI pipelines. |

---

## 2. Repository and Docker Architecture Overview

Inspecting the actual FlowBoard monorepo (`bun --version` = `1.4.2`, `packages/db/package.json`, `bun.lock`) shows:

- **Workspaces in `bun.lock`:** `apps/backend`, `apps/websockets`, `apps/frontend`, `packages/db`, `packages/ui`, `packages/eslint-config`, `packages/typescript-config`.
- **Shared dependency:** Both `backend` and `websockets` import `"db": "workspace:*"` (`packages/db/index.ts`), which uses `@prisma/client@^6.4.1` and `@prisma/adapter-pg`. Notice that `prisma@^6.4.1` (the CLI that runs `prisma generate`) lives in `packages/db`'s **`devDependencies`**, not `dependencies`.
- **Health endpoints already in the codebase:**
  - `apps/backend/index.ts`: `GET /health` ➔ `200 { status, timestamp }`
  - `apps/websockets/src/internalHandler.ts`: `GET /health` ➔ `200 { status: "ok", service: "websockets" }`
- **External database:** Neon PostgreSQL (`DATABASE_URL`), kept external (no local Postgres container).
- **Redis status:** No Redis client code exists in `apps/backend` or `apps/websockets` yet; the `redis` container in Compose prepares the exact `redis://redis:6379` infrastructure cleanly for your next milestone.

```mermaid
flowchart LR
    Browser["Browser on Host (Windows)"]
    FE["frontend (nginx-unprivileged :8080 -> 127.0.0.1:5173)"]
    API["backend (bun 1.4.2 :3001 -> 127.0.0.1:3001)"]
    WS["websockets (bun 1.4.2 :3002 -> 127.0.0.1:3002)"]
    Redis["redis:7.4.0-alpine (:6379 internal only)"]
    Neon[("Neon PostgreSQL (External Cloud)")]

    Browser -->|"http://localhost:5173"| FE
    Browser -->|"VITE_API_URL (http://localhost:3001)"| API
    Browser <-->|"VITE_WS_URL (ws://localhost:3002)"| WS
    API -->|"WS_INTERNAL_URL (http://websockets:3002)"| WS
    API -->|"REDIS_URL (redis://redis:6379)"| Redis
    API -->|"DATABASE_URL"| Neon
    WS -->|"DATABASE_URL"| Neon
```

### `EXPOSE` vs Published `ports` vs Internal Communication

- **`EXPOSE 3001` (Dockerfile):** Documentation metadata only. It opens **no** firewall or host ports by itself.
- **`ports: ["127.0.0.1:3001:3001"]` (Compose):** Actually maps host port `3001` on `localhost` into container port `3001` so your browser on Windows can reach the container. Binding `127.0.0.1:` ensures services aren't exposed to everyone on your local Wi-Fi/LAN.
- **Internal communication (no `ports:` needed):** Containers on the same Compose network talk directly to the container's listening port (e.g., `redis:6379`, `websockets:3002`). That is why `redis` does **not** publish `ports:` at all.

---

## 3. Docker Build Context and `.dockerignore`

### Purpose
Excludes host-specific dependencies, secrets, build artifacts, and editor clutter from the Docker build context sent from Windows to the Linux Docker daemon.

### Concepts involved
When you run `docker build -f apps/backend/Dockerfile .`, the `.` at the end is the **build context** (repo root). Docker sends everything inside `.` **not** matched by `.dockerignore` to the daemon before executing line 1 of the `Dockerfile`. Because `backend` and `websockets` depend on `packages/db` and root `bun.lock`, the build context **must** be the repository root (`.`).

### File path
`.dockerignore` (at repository root)

### Complete code
```dockerignore
# Version control & docs
.git
.gitignore
md
README.md

# Host dependencies & caches (Linux images install fresh Linux binaries)
node_modules
**/node_modules
.turbo
**/.turbo
.vite
**/.vite
dist
**/dist
out
build
*.tsbuildinfo

# Prisma generated client artifacts from host
packages/db/.prisma
**/.prisma

# Secrets & local env files (never bake into images)
.env
.env.*
**/.env
**/.env.*

# Logs, editor config & OS metadata
*.log
npm-debug.log*
.vscode
.idea
.DS_Store
Thumbs.db
```

### Code walkthrough
- `node_modules` & `**/node_modules`: Blocks both root and per-workspace Windows `node_modules` (which contain Windows native bindings for `bcrypt` and Prisma query engines that cannot run on Linux).
- `.env` / `.env.*` / `**/.env*`: Prevents `apps/backend/.env`, `apps/websockets/.env`, `packages/db/.env`, and `.env.docker` from ever being copied into an image layer via `COPY`.
- `packages/db/prisma/` is **not** ignored—only `.prisma` generated artifacts are ignored so `schema.prisma` and migrations stay available for `prisma generate`.

### Best practices
- Keeps every `package.json`, `bun.lock`, `tsconfig.json`, and `packages/db/prisma/schema.prisma` intact in the build context while blocking hundreds of MBs of host `node_modules`.
- Protects credentials from leaking into `docker history` layers.

### Verification
Run from repo root after saving `.dockerignore` (checked later when building `backend`):
- Ensure `apps/backend/.env` and `node_modules` are matched by confirming a fast context transfer (`transferring context: ...` under a few MBs instead of 500+ MB).

### Common mistakes
- Putting `*.prisma` in `.dockerignore` instead of `**/.prisma` (which would block `schema.prisma` and break `prisma generate`).
- Ignoring `package.json` or `packages/` wholesale, which breaks monorepo workspace resolution.

---

## 4. Backend Application Prep & `apps/backend/Dockerfile`

Before building the backend container, apply **three small, clean code improvements** (total ~20 lines) so production secrets, local HTTP Docker cookies, and container network binding work properly without abusing `NODE_ENV`.

### Minimal App Changes Needed for Production-Correct Docker

#### A. Enforce Strong Secrets & Explicit `COOKIE_SECURE` in `apps/backend/src/config/env.ts`
- **Why:** Currently `getRequiredSecret` only checks `value.length > 0`, which accepts `"123"` or leaked example strings in production. And `tokens.ts` currently ties `secure` cookies blindly to `NODE_ENV === "production"`, forcing people to lie about `NODE_ENV` for local HTTP Docker testing.
- **Change in `apps/backend/src/config/env.ts`:**

```ts
const INSECURE_PLACEHOLDERS = new Set([
  "flowboard_jwt_secret_dev_123",
  "flowboard_refresh_secret_dev_123",
  "flowboard_internal_ws_secret_dev_123",
  "changeme",
  "secret",
]);

function getRequiredSecret(name: string, devFallback: string): string {
  const value = process.env[name]?.trim();

  if (process.env.NODE_ENV === "production") {
    if (!value || value.length < 32) {
      throw new Error(`${name} must be at least 32 characters in production`);
    }
    if (INSECURE_PLACEHOLDERS.has(value)) {
      throw new Error(`${name} cannot use a default placeholder in production`);
    }
    return value;
  }

  return value && value.length > 0 ? value : devFallback;
}

function getCookieSecure(frontendUrl: string, isProd: boolean): boolean {
  const raw = process.env.COOKIE_SECURE?.trim().toLowerCase();
  if (raw === undefined || raw === "") {
    return isProd;
  }
  if (raw !== "true" && raw !== "false") {
    throw new Error('COOKIE_SECURE must be "true" or "false"');
  }
  const cookieSecure = raw === "true";
  if (frontendUrl.startsWith("https://") && !cookieSecure) {
    throw new Error("COOKIE_SECURE cannot be false when FRONTEND_URL uses HTTPS");
  }
  return cookieSecure;
}
```

And inside `export const env = { ... }`:
```ts
  COOKIE_SECURE: getCookieSecure(
    process.env.FRONTEND_URL || "http://localhost:5173",
    process.env.NODE_ENV === "production"
  ),
```

#### B. Use `env.COOKIE_SECURE` in `apps/backend/src/lib/tokens.ts`
Replace `secure: env.IS_PROD` and `sameSite: env.IS_PROD ? "none" : "lax"` in both `res.cookie(...)` and `res.clearCookie(...)` with:
```ts
        httpOnly: true,
        secure: env.COOKIE_SECURE,
        sameSite: env.COOKIE_SECURE ? "none" : "lax",
        path: "/",
```

#### C. Bind Explicitly to `0.0.0.0` in `apps/backend/index.ts`
Update line 49 from `app.listen(env.PORT, ...)` to:
```ts
app.listen(env.PORT, "0.0.0.0", () => {
  console.log(`FlowBoard REST API listening on 0.0.0.0:${env.PORT}`);
});
```

---

### Backend `Dockerfile`

### Purpose
Builds a minimal, non-root Linux container for the Express REST API with only backend + `db` production dependencies and a Linux-generated Prisma Client.

### Concepts involved
- **Filtered workspace install (`--filter`):** Installs dependencies only for `backend` and `db` instead of installing React/Vite/ESLint from `frontend` and `@repo/ui`.
- **Multi-stage separation (`deps-build` vs `deps-prod` vs `runner`):** `prisma` CLI (`6.4.1`) lives in `packages/db`'s `devDependencies`. Stage 1 installs dev deps to run `prisma generate`; Stage 2 runs `--production` to omit dev tools; Stage 3 copies only runtime `node_modules` + generated Prisma Client + backend source, running as non-root `bun`.

### File path
`apps/backend/Dockerfile`

### Complete code
```dockerfile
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
```

### Code walkthrough
- `FROM oven/bun:1.4.2-slim`: Pinned Debian-slim Bun image matching local Bun `1.4.2`. Debian glibc ensures `bcrypt` and Prisma's native engine work cleanly.
- Copying all workspace `package.json` files: Bun's `--frozen-lockfile` validates the workspace graph listed in `bun.lock` (`apps/*`, `packages/*`), so all manifests must exist even when filtering to `backend` and `db`.
- `deps-build` vs `deps-prod`: Excludes `@types/*` and `prisma` CLI from the final image while preserving the generated `.prisma` query engine.
- `--chown=bun:bun` + `USER bun`: Ensures the running process has read/execute access as UID `1000` (`bun`) instead of `root`, without touching `chmod 777`.
- `CMD ["bun", "run", "apps/backend/index.ts"]`: Exec-form array runs `bun` directly as PID 1 so `SIGTERM` from `docker stop` shuts down the process cleanly without shell wrapper lag.

### Best practices
- Fixes the `oven/bun: 1.4` and `--no-install-reccomends` typos.
- Drops devDependencies and unrelated frontend/UI dependencies.
- Runs unprivileged (`USER bun`) on an exact pinned image tag.

### Verification
See Step 5 immediately below to build and test this container before moving on.

### Common mistakes
- Leaving a space in `oven/bun: 1.4` (Docker rejects the tag).
- Running `bun --cwd packages/db run generate` *after* `--production` install (`prisma` CLI won't exist).
- Forgetting `packages/ui/package.json` / `packages/eslint-config/package.json` / `packages/typescript-config/package.json` when using `--frozen-lockfile`.

---

## 5. Independent Backend Build and Verification

### Purpose
Test `apps/backend` in isolation before adding other containers so any build, secret-validation, or Neon DB issue is caught immediately.

### Concepts involved
Running one container directly with `docker build` and `docker run` using `--rm` (auto-clean on exit) and `--env-file` (passing runtime env vars without baking them into the image).

### Verification
From the repository root (`FlowBoard/`):

```powershell
# 1. Build the backend image independently
docker build -f apps/backend/Dockerfile -t flowboard-backend:local .

# 2. Check the non-root user inside the built image (Expected output: bun)
docker run --rm flowboard-backend:local whoami

# 3. Verify production secret rejection works (Expected: exits 1 with missing/32-char error)
docker run --rm -e NODE_ENV=production flowboard-backend:local

# 4. Run backend with your .env.docker values (once created in Step 10, or pass test env vars)
docker run --rm -p 127.0.0.1:3001:3001 `
  -e NODE_ENV=production `
  -e COOKIE_SECURE=false `
  -e DATABASE_URL="YOUR_NEON_URL" `
  -e JWT_SECRET="replace_with_32_plus_char_random_hex_secret_a" `
  -e REFRESH_SECRET="replace_with_32_plus_char_random_hex_secret_b" `
  -e INTERNAL_WS_SECRET="replace_with_32_plus_char_random_hex_secret_c" `
  -e FRONTEND_URL="http://localhost:5173" `
  flowboard-backend:local
```

In a second terminal, verify HTTP health:
```powershell
curl.exe -i http://localhost:3001/health
```
Expected result: `HTTP/1.1 200 OK` with `{"status":"ok","timestamp":"..."}`. Press `Ctrl+C` to stop the test container.

### Common mistakes
- Running `docker build` from inside `apps/backend` instead of repo root `.` (`COPY package.json bun.lock` fails because parent files are outside the build context).
- Passing `SMTP_USER=""` in `NODE_ENV=production` and trying `/signup`: `mailer.ts` intentionally throws `"SMTP_USER and SMTP_PASS are required in production"` so production never leaks OTPs into logs. Use real SMTP creds (e.g., Gmail App Password / Brevo) when testing email routes in `NODE_ENV=production`.

---

## 6. WebSocket Application Prep & `apps/websockets/Dockerfile`

### Minimal App Changes Needed
1. **Strict production secret check in `apps/websockets/src/config/env.ts`:**
   Update `getRequiredSecret` identically to the backend so short or placeholder secrets fail fast in `NODE_ENV=production`:
   ```ts
   const INSECURE_PLACEHOLDERS = new Set([
     "flowboard_jwt_secret_dev_123",
     "flowboard_internal_ws_secret_dev_123",
     "changeme",
     "secret",
   ]);

   function getRequiredSecret(name: string, devFallback: string): string {
     const value = process.env[name]?.trim();
     if (process.env.NODE_ENV === "production") {
       if (!value || value.length < 32) {
         throw new Error(`${name} must be at least 32 characters in production`);
       }
       if (INSECURE_PLACEHOLDERS.has(value)) {
         throw new Error(`${name} cannot use a default placeholder in production`);
       }
       return value;
     }
     return value && value.length > 0 ? value : devFallback;
   }
   ```
2. **Explicit `0.0.0.0` binding in `apps/websockets/index.ts`:**
   Update `httpServer.listen` at the bottom of `apps/websockets/index.ts`:
   ```ts
   httpServer.listen(env.WS_PORT, "0.0.0.0", () => {
     console.log(`Flowboard websocket & internal push server listening on 0.0.0.0:${env.WS_PORT}`);
   });
   ```

---

### WebSockets `Dockerfile`

### Purpose
Builds a minimal, non-root Linux container for `apps/websockets` containing only `websockets` + `db` production dependencies and the Linux Prisma Client.

### Concepts involved
- **Mirrored dependency isolation:** `apps/websockets` does not use Express, Bcrypt, Nodemailer, or React. Filtering `--filter websockets --filter db` keeps those packages out of the WS image completely.
- **Least-privilege runtime:** Runs as non-root `bun` (`uid=1000`).

### File path
`apps/websockets/Dockerfile`

### Complete code
```dockerfile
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
RUN bun run --cwd packages/db generate

# Stage generated .prisma client (contains index.js) at a stable path for deps-prod
RUN mkdir -p /prisma-gen && \
    for d in /app/node_modules/.bun/@prisma+client*/node_modules/.prisma; do \
      if [ -f "$d/client/index.js" ]; then cp -r "$d" /prisma-gen/.prisma; break; fi; \
    done && \
    test -f /prisma-gen/.prisma/client/index.js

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

COPY --from=deps-build /prisma-gen/.prisma /tmp/.prisma
RUN for d in /app/node_modules/.bun/@prisma+client*/node_modules; do \
      rm -rf "$d/.prisma" && cp -r /tmp/.prisma "$d/.prisma"; \
    done && rm -rf /tmp/.prisma

# ---- Stage 3: Final non-root runtime image ----
FROM oven/bun:1.4.2-slim AS runner
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Copy Bun isolated store + workspace node_modules symlinks
COPY --from=deps-prod --chown=bun:bun /app/node_modules ./node_modules
COPY --from=deps-prod --chown=bun:bun /app/packages/db/node_modules ./packages/db/node_modules
COPY --from=deps-prod --chown=bun:bun /app/apps/websockets/node_modules ./apps/websockets/node_modules

COPY --chown=bun:bun package.json ./package.json
COPY --chown=bun:bun packages/db ./packages/db
COPY --chown=bun:bun apps/websockets ./apps/websockets

USER bun
EXPOSE 3002

CMD ["bun", "run", "apps/websockets/index.ts"]
```

### Code walkthrough
- Identical 3-stage pattern to `apps/backend/Dockerfile`, scoped strictly to `websockets` + `db`.
- Copies `apps/websockets` source only after `node_modules` and Prisma Client are cached, so editing `roomManager.ts` or `internalHandler.ts` rebuilds in seconds.

### Best practices
- Excludes Express/Nodemailer/Frontend packages and dev tools (`@types/*`, `prisma` CLI) from the WS runtime image.
- Binds port `3002` explicitly to `0.0.0.0` inside the container and runs unprivileged as `bun`.

### Verification
See Step 7 below.

### Common mistakes
- Generating Prisma Client without copying `packages/db/prisma/schema.prisma` first.
- Using mismatched `JWT_SECRET` or `INTERNAL_WS_SECRET` between `backend` and `websockets` (causes `401` loops on WS upgrades or failed internal pushes).

---

## 7. Independent WebSocket Build and Verification

### Purpose
Confirm the WebSocket image builds cleanly, runs as `bun`, serves `/health`, and rejects unauthenticated `/internal/broadcast` requests.

### Verification
From the repository root (`FlowBoard/`):

```powershell
# 1. Build WS image
docker build -f apps/websockets/Dockerfile -t flowboard-websockets:local .

# 2. Verify non-root user (Expected: bun)
docker run --rm flowboard-websockets:local whoami

# 3. Start WS container with ONLY the 3 env vars it actually requires
docker run --rm -p 127.0.0.1:3002:3002 `
  -e NODE_ENV=production `
  -e DATABASE_URL="YOUR_NEON_URL" `
  -e JWT_SECRET="replace_with_32_plus_char_random_hex_secret_a" `
  -e INTERNAL_WS_SECRET="replace_with_32_plus_char_random_hex_secret_c" `
  flowboard-websockets:local
```

In a second terminal:
```powershell
# Check WS health endpoint (Expected: 200 {"status":"ok","service":"websockets"})
curl.exe -i http://localhost:3002/health

# Check internal push guard without secret (Expected: 401 {"error":"Invalid internal secret"})
curl.exe -i -X POST http://localhost:3002/internal/broadcast -H "Content-Type: application/json" -d "{}"
```
Press `Ctrl+C` to stop the test container.

### Common mistakes
- Testing `/internal/broadcast` with `200` in mind without passing `x-internal-secret` — `401` is the **expected** healthy response when the header is missing.

---

## 8. Redis Configuration (Internal Network Service)

### Purpose
Provides a persistent Redis 7.4 instance on the private Docker network (`redis://redis:6379`) ready for future rate-limiting, caching, and WebSocket Pub/Sub—without exposing Redis to the host or network.

### Concepts involved
- **Internal-only service:** No `ports:` key in `docker-compose.yml` means Redis is reachable **only** by containers sharing the Compose bridge network (`backend` via `redis://redis:6379`).
- **AOF persistence (`--appendonly yes`):** Writes an append-only log to `/data` inside the container, backed by a named Docker volume (`redis_data`) so data survives container restarts.

### Verification (using standalone Redis test before full Compose)
```powershell
# Quick one-off test with exact pinned image tag (auto-removes after exit)
docker run --rm --name redis-test redis:7.4.0-alpine redis-server --version
```
Once Compose is running (Step 11), you will inspect Redis cleanly from inside the network using:
```powershell
docker compose --env-file .env.docker exec redis redis-cli ping
```
Expected output: `PONG`.

### Common mistakes
- Publishing `6379:6379` "just to test"—an unauthenticated Redis bound to `0.0.0.0:6379` is a major security risk if your machine is on a shared network. Always use `docker compose exec redis redis-cli` instead.

---

## 9. Frontend `Dockerfile` and Nginx Configuration

### Purpose
Builds the React + Vite + Tailwind bundle in Stage 1 (`bun`), then serves static files cleanly as a **non-root user** via `nginx/nginx-unprivileged` in Stage 2 with proper SPA routing and cache headers.

### Concepts involved
- **Multi-stage frontend build:** Node/Bun, Vite, and TypeScript are needed *only* to compile `.tsx` into HTML/CSS/JS inside `dist/`. Leaving them out of Stage 2 shrinks the final image dramatically.
- **Unprivileged Nginx (`nginxinc/nginx-unprivileged:1.27.5-alpine`):** Official verified Nginx unprivileged image (replaces archived `nginxinc/nginx-unprivileged`). Runs as user `nginx` (`uid=101`), stores its PID in `/tmp/nginx.pid`, and listens on port **`8080`** (unprivileged users cannot bind privileged ports `< 1024` like `80`).
- **Cache splitting:** Vite hashes filenames inside `/assets/` (`index-F6kTQ14W.js`), so `/assets/` can be cached for 1 year safely—**but** `index.html` must never be aggressively cached, or browsers keep loading stale HTML pointing to old hashes after you redeploy. Also, missing `/assets/*` files must return `404`, not fall back to `index.html`.

### File path 1 (Nginx Config)
`apps/frontend/nginx.conf`

### Complete code (`apps/frontend/nginx.conf`)
```nginx
server {
    listen 8080;
    server_name _;

    root /usr/share/nginx/html;
    index index.html;

    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml;

    # Hashed Vite assets: aggressive 1-year cache, return 404 if asset does not exist
    location /assets/ {
        expires 1y;
        add_header Cache-Control "public, immutable" always;
        try_files $uri =404;
    }

    # Never cache index.html aggressively so deploys take effect immediately
    location = /index.html {
        add_header Cache-Control "no-cache, no-store, must-revalidate" always;
    }

    # SPA fallback for React Router routes (/orgs, /invite, /orgs/:id/boards)
    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

### File path 2 (Frontend Dockerfile)
`apps/frontend/Dockerfile`

### Complete code (`apps/frontend/Dockerfile`)
```dockerfile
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
```

### Code walkthrough
- `RUN bun install --frozen-lockfile --filter frontend`: Installs only frontend build dependencies (React, Vite, Tailwind, Lucide, TypeScript).
- `ARG VITE_*` + `ENV VITE_*`: `ARG` accepts values at `docker build` time; `ENV` exposes them to `bun --cwd apps/frontend run build`.
- **Why changing a `VITE_*` variable requires rebuilding the frontend image:** Vite runs static string replacement on `import.meta.env.VITE_*` during `vite build`. Changing `.env.docker` without `--build` leaves the old URLs baked inside `dist/assets/*.js`.
- **Never pass secrets into `VITE_*` or frontend `ARG`s:** Everything in `dist/` is downloaded and readable by anyone in browser DevTools.
- `nginxinc/nginx-unprivileged:1.27.5-alpine` already switches to `USER 101` (`nginx`) and listens on `8080`. Copying directly to `/etc/nginx/conf.d/default.conf` overwrites the default config cleanly in one layer.

### Best practices
- Non-root Nginx (`uid=101`) without `chmod 777` or root port `80`.
- Explicit `=404` on `/assets/` and `no-cache` on `/index.html`.
- Filtered frontend install + discarded build tools in Stage 2.

### Verification
From the repository root (`FlowBoard/`):

```powershell
# 1. Build frontend image
docker build -f apps/frontend/Dockerfile `
  --build-arg VITE_API_URL=http://localhost:3001 `
  --build-arg VITE_WS_URL=ws://localhost:3002 `
  -t flowboard-frontend:local .

# 2. Check non-root runtime user (Expected: nginx)
docker run --rm flowboard-frontend:local whoami

# 3. Run frontend container mapped to localhost:5173 -> container 8080
docker run --rm -p 127.0.0.1:5173:8080 flowboard-frontend:local
```

In a second terminal:
```powershell
# Deep-link React Router route returns 200 (index.html) with no-cache header
curl.exe -i http://localhost:5173/orgs

# Missing static asset returns 404 (NOT index.html!)
curl.exe -i http://localhost:5173/assets/does-not-exist.js
```

### Common mistakes
- Mapping `"5173:80"` when using `nginx/nginx-unprivileged` (Nginx is listening on `8080`, not `80`).
- Putting `try_files $uri $uri/ /index.html;` inside `location /assets/` (masks broken asset links as `200 OK` HTML, causing browser `Unexpected token '<'` MIME errors).

---

## 10. Environment Configuration & Least Privilege

### Purpose
Keep real secrets out of Git and Docker images, generate strong random secrets, and pass each container **only** the variables it genuinely needs.

### Concepts involved — Know All 6 Variable Mechanisms

| Mechanism | When Evaluated | Where It Lives | Use in FlowBoard |
| :--- | :--- | :--- | :--- |
| **`ARG`** | `docker build` only | Disappears after build (except image history) | `VITE_API_URL`, `VITE_WS_URL`, `VITE_GOOGLE_CLIENT_ID` |
| **Dockerfile `ENV`** | Build + Runtime | Baked into image | Copying `ARG` into `vite build`; never use for secrets! |
| **Compose `--env-file`** | Before Compose parses YAML | Host CLI (`docker compose --env-file .env.docker up`) | Feeds `${VAR}` interpolation inside `docker-compose.yml` |
| **Compose variable interpolation (`${VAR}`)** | Compose startup | `docker-compose.yml` | Lets you pass selective `environment:` keys per service |
| **Compose `env_file:`** | Container runtime | Injects **entire** file into container | Avoid when services need different secrets (violates least privilege) |
| **Runtime `environment:`** | Container startup | Per-service block in `docker-compose.yml` | Best way to give `websockets` only its 3 required secrets |

### Minimal `.gitignore` Check
Inspecting `.gitignore` shows lines 8–10:
```gitignore
.env
.env.*
!.env.example
```
Because `.env.*` matches `.env.docker.example`, add one line to `.gitignore` so `.env.docker.example` can be tracked in Git while `.env.docker` stays ignored:
```gitignore
!.env.docker.example
```

### Generating Cryptographically Secure Secrets
Run this in PowerShell (using Bun's `node:crypto`, no extra tool needed) three times to generate unique 64-character hex secrets for `JWT_SECRET`, `REFRESH_SECRET`, and `INTERNAL_WS_SECRET`:

```powershell
bun -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### File path
`.env.docker.example` (at repository root)

### Complete code
```env
# ==========================================
# FlowBoard Docker Environment Template
# Copy to .env.docker and fill real values before running Compose
# NEVER commit .env.docker to Git
# ==========================================

# PostgreSQL (Neon connection string)
DATABASE_URL=

# Auth & Internal Secrets (generate >= 32 chars each via:
# bun -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))" )
JWT_SECRET=
REFRESH_SECRET=
INTERNAL_WS_SECRET=

# Public client / CORS origins
FRONTEND_URL=http://localhost:5173
VITE_API_URL=http://localhost:3001
VITE_WS_URL=ws://localhost:3002

# Set "false" ONLY for local HTTP Docker testing; MUST be "true" behind HTTPS in prod
COOKIE_SECURE=false

# SMTP (Required when NODE_ENV=production; production rejects silent OTP log fallback)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
EMAIL_FROM=

# Optional Google OAuth Client ID (must match across backend & frontend if used)
GOOGLE_CLIENT_ID=
```

### Code walkthrough
- All secrets (`DATABASE_URL`, `JWT_SECRET`, `REFRESH_SECRET`, `INTERNAL_WS_SECRET`) start empty so insecure placeholders can never accidentally be deployed.
- `COOKIE_SECURE=false` keeps `NODE_ENV=production` enabled (so strict secret checks and strict SMTP checks stay enforced) while allowing refresh cookies to work over local `http://localhost:5173`.
- Notice `VITE_GOOGLE_CLIENT_ID` doesn't even need to be duplicated in `.env.docker`—Compose passes `${GOOGLE_CLIENT_ID:-}` directly into `frontend`'s `VITE_GOOGLE_CLIENT_ID` build arg.

### Verification
1. Run `cp .env.docker.example .env.docker` and populate `DATABASE_URL`, the 3 generated secrets, and SMTP credentials.
2. Run `git status` and confirm `.env.docker` does **not** appear as untracked (it is ignored by `.env.*`), while `.env.docker.example` is allowed once `!.env.docker.example` is added to `.gitignore`.

---

## 11. Docker Compose Integration (`docker-compose.yml`)

### Purpose
Connects `redis`, `websockets`, `backend`, and `frontend` with least-privilege env injection, internal service networking, healthchecks, and genuine startup ordering.

### Concepts involved
- **Auto-managed container names:** Omitting `container_name` lets Compose name containers cleanly (`flowboard-backend-1`), avoiding collisions and allowing scaling if needed later.
- **Genuine `depends_on`:** `backend` sends internal HTTP pushes to `websockets` (and will connect to `redis`), so `backend` waits on `redis` and `websockets` healthchecks. `frontend` serves static files to the user's browser and makes zero server-side calls to `backend` at startup, so it does **not** carry an artificial `depends_on`.
- **Important reliability note:** `depends_on` + `healthcheck` only coordinates **initial startup order**. If `redis` or `websockets` restarts later, applications still need runtime error handling and retry/reconnect logic (such as `RealtimeContext`'s reconnect loop and `realtime.ts`'s `try/catch` + `AbortSignal.timeout(3000)`).

### Least-Privilege Per-Service Environment Matrix

| Variable | `redis` | `websockets` | `backend` | `frontend` (Build Arg) |
| :--- | :---: | :---: | :---: | :---: |
| `DATABASE_URL` | — | Yes | Yes | — |
| `JWT_SECRET` | — | Yes | Yes | — |
| `INTERNAL_WS_SECRET` | — | Yes | Yes | — |
| `REFRESH_SECRET` | — | — | Yes | — |
| `COOKIE_SECURE` | — | — | Yes | — |
| `FRONTEND_URL` | — | — | Yes | — |
| `SMTP_*` / `EMAIL_FROM` | — | — | Yes | — |
| `WS_INTERNAL_URL` / `REDIS_URL` | — | — | Yes | — |
| `GOOGLE_CLIENT_ID` | — | — | Yes | Yes (`VITE_GOOGLE_CLIENT_ID`) |
| `VITE_API_URL` / `VITE_WS_URL` | — | — | — | Yes |

### File path
`docker-compose.yml` (at repository root)

### Complete code
```yaml
services:
  redis:
    image: redis:7.4.0-alpine
    restart: unless-stopped
    command: ["redis-server", "--appendonly", "yes"]
    # No host ports published — accessible only via internal Docker network (redis://redis:6379)
    volumes:
      - redis_data:/data
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 3s
      retries: 5
      start_period: 5s

  websockets:
    build:
      context: .
      dockerfile: apps/websockets/Dockerfile
    restart: unless-stopped
    ports:
      - "127.0.0.1:3002:3002"
    environment:
      NODE_ENV: production
      WS_PORT: "3002"
      DATABASE_URL: ${DATABASE_URL:?DATABASE_URL is required in .env.docker}
      JWT_SECRET: ${JWT_SECRET:?JWT_SECRET is required in .env.docker}
      INTERNAL_WS_SECRET: ${INTERNAL_WS_SECRET:?INTERNAL_WS_SECRET is required in .env.docker}
    healthcheck:
      test:
        [
          "CMD",
          "bun",
          "-e",
          "fetch('http://127.0.0.1:3002/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))",
        ]
      interval: 15s
      timeout: 5s
      retries: 5
      start_period: 10s

  backend:
    build:
      context: .
      dockerfile: apps/backend/Dockerfile
    restart: unless-stopped
    ports:
      - "127.0.0.1:3001:3001"
    environment:
      NODE_ENV: production
      PORT: "3001"
      DATABASE_URL: ${DATABASE_URL:?DATABASE_URL is required in .env.docker}
      JWT_SECRET: ${JWT_SECRET:?JWT_SECRET is required in .env.docker}
      REFRESH_SECRET: ${REFRESH_SECRET:?REFRESH_SECRET is required in .env.docker}
      INTERNAL_WS_SECRET: ${INTERNAL_WS_SECRET:?INTERNAL_WS_SECRET is required in .env.docker}
      FRONTEND_URL: ${FRONTEND_URL:-http://localhost:5173}
      COOKIE_SECURE: ${COOKIE_SECURE:-true}
      WS_INTERNAL_URL: http://websockets:3002
      REDIS_URL: redis://redis:6379
      SMTP_HOST: ${SMTP_HOST:-smtp.gmail.com}
      SMTP_PORT: ${SMTP_PORT:-587}
      SMTP_USER: ${SMTP_USER:-}
      SMTP_PASS: ${SMTP_PASS:-}
      EMAIL_FROM: ${EMAIL_FROM:-}
      GOOGLE_CLIENT_ID: ${GOOGLE_CLIENT_ID:-}
    depends_on:
      redis:
        condition: service_healthy
      websockets:
        condition: service_healthy
    healthcheck:
      test:
        [
          "CMD",
          "bun",
          "-e",
          "fetch('http://127.0.0.1:3001/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))",
        ]
      interval: 15s
      timeout: 5s
      retries: 5
      start_period: 10s

  frontend:
    build:
      context: .
      dockerfile: apps/frontend/Dockerfile
      args:
        VITE_API_URL: ${VITE_API_URL:-http://localhost:3001}
        VITE_WS_URL: ${VITE_WS_URL:-ws://localhost:3002}
        VITE_GOOGLE_CLIENT_ID: ${GOOGLE_CLIENT_ID:-}
    restart: unless-stopped
    ports:
      - "127.0.0.1:5173:8080"
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:8080/ >/dev/null 2>&1 || exit 1"]
      interval: 15s
      timeout: 5s
      retries: 5
      start_period: 5s

volumes:
  redis_data:
```

### Prisma Migrations Strategy (Important!)
- **`prisma generate`** (build-time, no DB connection needed): Generates the TypeScript client inside each image. Already handled cleanly in `backend` and `websockets` Dockerfiles.
- **Schema migrations** (runtime against Neon PostgreSQL): **Never** run `prisma db push` in production and **never** auto-run migrations from every container startup (multiple containers migrating simultaneously causes lock/race conditions).
- Run migrations deliberately from your host or a controlled CI step before starting updated containers:
  - Development: `bun --cwd packages/db run migrate`
  - Production / Staging: `bun --cwd packages/db run prisma migrate deploy`

---

## 12. Complete Application Verification

> **Verification Transparency:**
> - **Verified during this review (by me):** Host Bun version (`1.4.2`), Docker version (`29.10.1`), all workspace `package.json` & `bun.lock` structures, exact base image tag existence (`oven/bun:1.4.2-slim`, `nginxinc/nginx-unprivileged:1.27.5-alpine`, `redis:7.4.0-alpine`), Prisma/auth/cookie/CORS/healthcheck source files, and `.gitignore` rules.
> - **Still to execute on your machine (by you):** Applying the minimal config updates, building the Docker images via Docker Desktop, running `docker compose --env-file .env.docker up --build`, and verifying the live runtime checks below.

### Full Stack Verification Commands

Start the entire stack from `FlowBoard/`:
```powershell
docker compose --env-file .env.docker up --build -d
```

Run these checks one by one:

1. **Container startup & health status:**
   ```powershell
   docker compose --env-file .env.docker ps
   ```
   *Expected:* `redis`, `websockets`, `backend`, and `frontend` all show `Up ... (healthy)`.

2. **Image sizes & pinned tags:**
   ```powershell
   docker images "flowboard*"
   ```
   *Expected:* `frontend` should be tiny (~45–55 MB via Nginx unprivileged), and `backend`/`websockets` are significantly leaner without frontend/dev dependencies.

3. **Non-root runtime users inside every container:**
   ```powershell
   docker compose --env-file .env.docker exec backend whoami
   docker compose --env-file .env.docker exec websockets whoami
   docker compose --env-file .env.docker exec frontend whoami
   ```
   *Expected:* `bun`, `bun`, and `nginx`.

4. **Confirm Redis is NOT exposed to host ports & test Redis persistence:**
   ```powershell
   # Should return an error/empty because port 6379 is NOT published!
   docker compose --env-file .env.docker port redis 6379

   # Test Redis read/write inside Docker network
   docker compose --env-file .env.docker exec redis redis-cli SET docker_test "ok"
   docker compose --env-file .env.docker restart redis
   docker compose --env-file .env.docker exec redis redis-cli GET docker_test
   ```
   *Expected:* `port` reports no public port; `GET docker_test` returns `"ok"` even after restarting `redis` (proving `redis_data` volume + AOF persistence work).

5. **Backend API & Neon DB connectivity:**
   ```powershell
   curl.exe -i http://localhost:3001/health
   ```
   *Expected:* `200 OK`. Sign in through `http://localhost:5173/signin` and verify `GET /organizations` returns your Neon PostgreSQL workspaces and `Set-Cookie: flowboard_refresh_token=...` is stored (and survives an explicit `/refresh` call).

6. **WebSocket connectivity & Backend ➔ WebSocket internal push:**
   - Open `http://localhost:5173` in **two browser tabs** on the same Kanban board.
   - Verify the live badge turns green (`Live`) and both avatars appear in the presence stack.
   - Move/create an issue in Tab 1 ➔ verify Tab 2 updates immediately without refreshing.

7. **Frontend routing, caching & missing asset check:**
   - Open `http://localhost:5173/orgs` and press **F5 (Refresh)** ➔ loads cleanly (`200 OK`).
   - Run `curl.exe -i http://localhost:5173/assets/missing.js` ➔ returns `404 Not Found`.

8. **Logs & restart recovery:**
   ```powershell
   docker compose --env-file .env.docker logs --tail=50 backend websockets
   docker compose --env-file .env.docker restart backend
   ```
   *Expected:* Zero leaked secrets or OTPs in logs; `backend` comes back healthy automatically.

> **WARNING — Destructive Command:**  
> - `docker compose --env-file .env.docker down` stops and removes containers & network while **keeping** `redis_data`.  
> - `docker compose --env-file .env.docker down -v` **PERMANENTLY DELETES** all named volumes (`redis_data`) and all data stored inside Redis! Only use `-v` when you intentionally want a blank wipe.

---

## 13. Debugging and Troubleshooting

| Symptom | Likely Cause | How to Fix |
| :--- | :--- | :--- |
| **`DATABASE_URL is required in .env.docker`** on `docker compose up` | Forgot `--env-file .env.docker` when starting Compose. | Always run `docker compose --env-file .env.docker ...` (Compose only reads `.env` by default, not `.env.docker`). |
| **`Bind for 127.0.0.1:3001 failed: port is already allocated`** | Old local `bun run dev` terminals are still running. | Stop local `bun run dev` processes (`Ctrl+C`) before starting Compose. |
| **WS toggles `connecting` / `disconnected` in Docker** | `JWT_SECRET` mismatch, or `COOKIE_SECURE=true` blocked refresh cookie on local HTTP causing `401` token loop. | Verify `JWT_SECRET` in `.env.docker` is `>= 32` chars and shared by `backend` & `websockets`, and set `COOKIE_SECURE=false` for local `http://localhost:5173`. |
| **`SMTP_USER and SMTP_PASS are required in production`** | Using `NODE_ENV=production` without SMTP creds during `/signup` or `/invite`. | Provide real SMTP credentials in `.env.docker` (or test verified accounts; production intentionally refuses silent OTP console fallbacks). |
| **Frontend still points to old `VITE_API_URL`** | Edited `.env.docker` and restarted without rebuilding. | Rebuild frontend: `docker compose --env-file .env.docker up --build -d frontend`. |
| **Prisma error `libssl.so` / OpenSSL missing** | Missing `openssl` in runtime stage. | Ensure Stage 3 of `backend` and `websockets` Dockerfiles installs `openssl ca-certificates`. |

---

## 14. Final Best-Practices Checklist & Summary

### Files to Create
- `.dockerignore`
- `apps/backend/Dockerfile`
- `apps/websockets/Dockerfile`
- `apps/frontend/Dockerfile`
- `apps/frontend/nginx.conf`
- `docker-compose.yml`
- `.env.docker.example` (plus your local gitignored `.env.docker`)

### Existing Files Requiring Minimal Changes
- `.gitignore`: Add `!.env.docker.example` under `!.env.example`.
- `apps/backend/src/config/env.ts`: Enforce `>= 32`-char non-placeholder secrets in production + add validated `COOKIE_SECURE`.
- `apps/backend/src/lib/tokens.ts`: Read `env.COOKIE_SECURE` instead of `env.IS_PROD` for cookie `secure` and `sameSite`.
- `apps/backend/index.ts`: Bind explicitly to `"0.0.0.0"` (`app.listen(env.PORT, "0.0.0.0", ...)`).
- `apps/websockets/src/config/env.ts`: Enforce `>= 32`-char non-placeholder secrets in production.
- `apps/websockets/index.ts`: Bind explicitly to `"0.0.0.0"` (`httpServer.listen(env.WS_PORT, "0.0.0.0", ...)`).

### Commands to Build and Run
```powershell
# Copy template and fill real secrets & DATABASE_URL
cp .env.docker.example .env.docker

# Build and start all services
docker compose --env-file .env.docker up --build -d

# View status & logs
docker compose --env-file .env.docker ps
docker compose --env-file .env.docker logs -f

# Stop cleanly (preserves volumes)
docker compose --env-file .env.docker down
```

### Verification Checklist
- [ ] All 4 containers reach `healthy` status (`docker compose --env-file .env.docker ps`)
- [ ] `backend`, `websockets`, and `frontend` run as non-root (`bun` / `nginx`)
- [ ] Redis port `6379` is **not** published on the host
- [ ] `backend` fails fast if `NODE_ENV=production` has missing/short/placeholder secrets
- [ ] `GET /health` returns `200` on `:3001` and `:3002`
- [ ] Auth signup/signin, `COOKIE_SECURE=false` refresh cookie rotation, and `/refresh` work locally
- [ ] Real-time WebSocket presence + `POST /internal/broadcast` sync works across 2 tabs
- [ ] `http://localhost:5173/orgs` refreshes cleanly (`200`), and `/assets/missing.js` returns `404`
- [ ] `redis_data` volume preserves keys across `docker compose restart redis`

### Docker Concepts Learned
- Root monorepo build contexts & `.dockerignore` filtering
- Layer caching (`package.json` + `bun.lock` before source `COPY`)
- Bun workspace `--filter` + `--production` multi-stage separation for Prisma Client generation
- Multi-stage Vite ➔ unprivileged Nginx SPA serving (`uid=101`, port `8080`, cache control)
- `EXPOSE` vs `127.0.0.1:` published ports vs internal bridge DNS (`websockets`, `redis`)
- Build `ARG` vs runtime `environment:` vs `--env-file` Compose interpolation & least privilege
- Exact version tag pinning, healthchecks, and genuine `depends_on` ordering

### Remaining Assumptions & Limitations
- **Neon PostgreSQL stays external:** Containers require internet access to reach Neon; no local Postgres container is included.
- **SMTP required in production mode:** Because `NODE_ENV=production` intentionally blocks logging OTPs to console (`apps/backend/src/lib/mailer.ts`), signup/invite/reset emails require valid `SMTP_USER` and `SMTP_PASS` in `.env.docker`.
- **Single WS replica for now:** `apps/websockets` still stores rooms in memory (`RoomManager`); horizontal scaling (`--scale websockets=2`) is the next milestone when wiring Redis Pub/Sub to `REDIS_URL`.
