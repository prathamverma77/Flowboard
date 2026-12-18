# FlowBoard — Production Deployment Architecture & Config Reference

This document records the **live production setup** for FlowBoard across **Vercel** (Frontend), **Render** (Backend + WebSockets via Docker), **Neon** (PostgreSQL), and **Upstash** (Redis).

> [!CAUTION]
> **Never store real secrets (`DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `REFRESH_SECRET`, `INTERNAL_WS_SECRET`, `SMTP_PASS`) in this Markdown file.** It is tracked by Git. Live secrets belong only in Vercel and Render Environment Variable settings.

---

## 1. Live Production Endpoints

| Service | Platform | Public URL | Deployment Method | Health Check |
|---|---|---|---|---|
| **Frontend** | Vercel | `https://flowboard-five-kappa.vercel.app` | Native Vite build (`apps/frontend`) | `/` |
| **Backend (REST API)** | Render | `https://flowboard-backend-4sm4.onrender.com` | Docker ([apps/backend/Dockerfile](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/Dockerfile)) | `/health` |
| **WebSockets (Realtime)** | Render | `https://flowboard-websockets.onrender.com` (`wss://flowboard-websockets.onrender.com`) | Docker ([apps/websockets/Dockerfile](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/Dockerfile)) | `/health` |
| **PostgreSQL** | Neon | External managed Postgres | Serverless Postgres | — |
| **Redis** | Upstash | External managed TLS Redis (`rediss://`) | Managed Redis | — |

---

## 2. How the 3 Deployments Depend on the Monorepo

```text
GitHub Monorepo (FlowBoard)
 ├── apps/frontend/       ──► Vercel (Independent! No workspace:* deps)
 │
 ├── packages/db/         ──┐
 ├── apps/backend/        ──┼─► Render BE (Docker, Root Context = ".")
 └── apps/websockets/     ──┴─► Render WS (Docker, Root Context = ".")
```

### Why Frontend Is Independent vs. Why Backend & WebSockets Use Root Docker Context

1. **Frontend (`apps/frontend`) on Vercel — Independent**
   - [apps/frontend/package.json](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/frontend/package.json) has **zero** internal `workspace:*` dependencies (it never touches Prisma or `packages/db`).
   - Vercel can safely use **Root Directory = `apps/frontend`**, build static assets (`dist/`), and serve React Router routes via [apps/frontend/vercel.json](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/frontend/vercel.json) (`rewrites` excluding `/assets/*`).
   - No Docker is used for Vercel.

2. **Backend (`apps/backend`) on Render — Docker + Repo Root Context**
   - Depends on `"db": "workspace:*"` in [packages/db](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/packages/db) and the root [bun.lock](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/bun.lock).
   - Must deploy with **Root Directory = `.`** and **Dockerfile Path = `apps/backend/Dockerfile`**.
   - During image build, Docker runs `bun install --frozen-lockfile --filter backend --filter db`, generates `@prisma/client`, installs `openssl` + `ca-certificates` for Neon TLS, and runs as non-root user `bun` (`CMD ["bun", "run", "apps/backend/index.ts"]`).

3. **WebSockets (`apps/websockets`) on Render — Docker + Repo Root Context**
   - Also depends on `"db": "workspace:*"` (for WS handshake profile lookup and board membership checks in [apps/websockets/src/auth.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/auth.ts)) and root `bun.lock`.
   - Must deploy with **Root Directory = `.`** and **Dockerfile Path = `apps/websockets/Dockerfile`**.
   - Shares the same Node/Bun image pattern, runs as non-root `bun`, and reads `WS_PORT || PORT` in [apps/websockets/src/config/env.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/config/env.ts#L25) so Render's dynamic port routing works cleanly.

---

## 3. Service Configuration Reference

### A. Frontend — Vercel
- **Root Directory:** `apps/frontend`
- **Framework Preset:** `Vite`
- **Build Command:** `bun run build` *(or `npm run build`)*
- **Output Directory:** `dist`
- **SPA Routing:** [apps/frontend/vercel.json](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/frontend/vercel.json) rewrites non-asset paths to `/index.html`

**Environment Variables (Public / Build-Time Only):**
```env
VITE_API_URL=https://flowboard-backend-4sm4.onrender.com
VITE_WS_URL=wss://flowboard-websockets.onrender.com
VITE_GOOGLE_CLIENT_ID=<google-oauth-web-client-id>
```
*(Changing any `VITE_*` variable requires a Vercel **Redeploy** because Vite bakes them into `dist/assets/*.js` at build time.)*

---

### B. Backend — Render (Docker)
- **Root Directory:** `.` *(repository root)*
- **Language / Runtime:** Docker
- **Dockerfile Path:** `apps/backend/Dockerfile`
- **Health Check Path:** `/health`

**Environment Variables (no `""` quotes in Render UI):**
```env
NODE_ENV=production
PORT=3001

DATABASE_URL=<neon-postgresql-connection-string>
REDIS_URL=<upstash-rediss-connection-string>

JWT_SECRET=<64-char-hex-shared-with-ws>
REFRESH_SECRET=<64-char-hex-unique-to-backend>
INTERNAL_WS_SECRET=<64-char-hex-shared-with-ws>

FRONTEND_URL=https://flowboard-five-kappa.vercel.app
COOKIE_SECURE=true
WS_INTERNAL_URL=https://flowboard-websockets.onrender.com

SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=<your-gmail-address>
SMTP_PASS=<16-char-gmail-app-password>
EMAIL_FROM=FlowBoard <your-gmail-address>

GOOGLE_CLIENT_ID=<google-oauth-web-client-id>
```

---

### C. WebSockets — Render (Docker)
- **Root Directory:** `.` *(repository root)*
- **Language / Runtime:** Docker
- **Dockerfile Path:** `apps/websockets/Dockerfile`
- **Health Check Path:** `/health`

**Environment Variables (no `""` quotes in Render UI):**
```env
NODE_ENV=production
WS_PORT=3002
PORT=3002

DATABASE_URL=<same-neon-postgresql-connection-string>
REDIS_URL=<same-upstash-rediss-connection-string>

JWT_SECRET=<exact-same-64-char-hex-as-backend>
INTERNAL_WS_SECRET=<exact-same-64-char-hex-as-backend>
```

---

## 4. Critical Cross-Service Rules (What Breaks If Misconfigured)

1. **No trailing slash on `FRONTEND_URL`:**
   - Must be `https://flowboard-five-kappa.vercel.app`, **never** `https://flowboard-five-kappa.vercel.app/`.
   - Controls Express CORS in [apps/backend/index.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/index.ts#L23-L27) and invite URLs in [apps/backend/src/lib/mailer.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/mailer.ts).
2. **Cross-domain Refresh Cookies (`COOKIE_SECURE=true`):**
   - Frontend (`vercel.app`) and Backend (`onrender.com`) are on different domains.
   - Setting `COOKIE_SECURE=true` makes [apps/backend/src/lib/tokens.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/tokens.ts#L44-L50) emit `secure: true, sameSite: "none"` so the `httpOnly` refresh cookie works across domains over HTTPS.
3. **Shared Redis + Shared Secrets between BE and WS:**
   - Backend publishes mutations to Redis channel `flowboard:ws` (or falls back to `POST ${WS_INTERNAL_URL}/internal/broadcast` with `x-internal-secret`).
   - Both BE and WS must share the exact same `REDIS_URL`, `DATABASE_URL`, `JWT_SECRET`, and `INTERNAL_WS_SECRET`.
4. **Google OAuth Origin:**
   - Google Cloud Console → OAuth Client → **Authorized JavaScript origins** must include `https://flowboard-five-kappa.vercel.app`.
5. **`wss://` (Secure WebSockets) on Frontend:**
   - Because Vercel loads over `https://`, browsers block insecure `ws://` connections. `VITE_WS_URL` must start with `wss://`.

---

## 5. Ongoing Operations & Verification

### Applying Database Schema Changes
Render containers do **not** auto-run Prisma migrations at boot (to prevent race conditions across restarts). Whenever `packages/db/prisma/schema.prisma` changes, run once locally against Neon:
```powershell
$env:DATABASE_URL="<neon-prod-url>"; bunx prisma migrate deploy --schema=packages/db/prisma/schema.prisma
```

### Quick Production Smoke Tests (`curl.exe` in Windows PowerShell)
```powershell
# 1. Health checks
curl.exe -s https://flowboard-backend-4sm4.onrender.com/health
curl.exe -s https://flowboard-websockets.onrender.com/health

# 2. CORS preflight check for Vercel origin
curl.exe -i -X OPTIONS https://flowboard-backend-4sm4.onrender.com/signin -H "Origin: https://flowboard-five-kappa.vercel.app" -H "Access-Control-Request-Method: POST"

# 3. DB + Zod + Upstash Redis rate-limiter check (expect HTTP 401 + RateLimit headers)
curl.exe -i -X POST https://flowboard-backend-4sm4.onrender.com/signin -H "Content-Type: application/json" -d "{\"email\":\"probe@example.com\",\"password\":\"wrongpass123\"}"
```

### Render Free Tier Note
Render free web services spin down after ~15 minutes of inactivity. The first request after idle takes ~30–50 seconds to cold-start the Backend/WebSocket containers before normal response times resume.
