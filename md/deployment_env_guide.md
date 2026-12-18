# FlowBoard — Deployment Environment Variables Guide (FE vs. BE vs. WS)

This guide lists **every environment variable** required to deploy FlowBoard across **3 separate services** (`apps/frontend`, `apps/backend`, `apps/websockets`), **which service gets which variable**, and **exact instructions on where to get each value**.

---

## 1. Quick Separation: Who Needs What

| Variable | Frontend (`apps/frontend`) | Backend (`apps/backend`) | WebSockets (`apps/websockets`) | Must Match Across Services? |
|---|---|---|---|---|
| `VITE_API_URL` | Yes | — | — | Matches Backend's HTTPS URL |
| `VITE_WS_URL` | Yes | — | — | Matches WebSockets' `wss://` URL |
| `VITE_GOOGLE_CLIENT_ID` | Optional | — | — | Must match Backend `GOOGLE_CLIENT_ID` |
| `NODE_ENV` | — (auto `production` on Vite build) | Yes (`production`) | Yes (`production`) | Yes |
| `PORT` / `WS_PORT` | — | `PORT` (auto by host or `3001`) | `WS_PORT` (`3002`) | Independent per service |
| `DATABASE_URL` | — | Yes | Yes | **Same Neon DB** |
| `REDIS_URL` | — | Yes | Yes | **Same Redis instance** |
| `JWT_SECRET` | — | Yes | Yes | **Exact same secret** |
| `INTERNAL_WS_SECRET` | — | Yes | Yes | **Exact same secret** |
| `REFRESH_SECRET` | — | Yes | — | Backend only (unique!) |
| `FRONTEND_URL` | — | Yes | — | Matches Vercel HTTPS URL |
| `COOKIE_SECURE` | — | Yes (`true`) | — | Backend only |
| `WS_INTERNAL_URL` | — | Yes | — | Backend → WS HTTPS/internal URL |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | — | Yes | — | Backend only |
| `GOOGLE_CLIENT_ID` | — | Optional | — | Must match `VITE_GOOGLE_CLIENT_ID` |

> [!CAUTION]
> **Never put secrets in Frontend (`VITE_*`)!** Vite bundles every `VITE_*` variable into public browser JavaScript. Only public URLs and your public Google Client ID belong in Vercel.

---

## 2. How to Generate / Obtain Every Value

### A. Neon PostgreSQL (`DATABASE_URL`)
1. Open the [Neon Console](https://console.neon.tech/) → select your project → click **Connect** (or **Connection Details**).
2. Choose your production branch/database and copy the PostgreSQL connection string:
   ```text
   postgresql://<user>:<password>@<ep-xxxx>.aws.neon.tech/neondb?sslmode=require
   ```
3. **Important:** Run your Prisma migrations against this production URL once from your laptop before users hit the API:
   ```powershell
   $env:DATABASE_URL="postgresql://<your-neon-prod-url>"; bunx prisma migrate deploy --schema=packages/db/prisma/schema.prisma
   ```

---

### B. Redis (`REDIS_URL`)
**Option 1 — Upstash Redis (free tier, works anywhere including Render/Railway/Fly):**
1. Go to [Upstash Console](https://console.upstash.com/) → **Create Database**.
2. Open the database → scroll to **Connect your database** → switch tab to **ioredis** or copy the Redis URL.
3. Make sure it starts with `rediss://` (double `s` = TLS required by Upstash):
   ```text
   rediss://default:<your_upstash_password>@<your-endpoint>.upstash.io:6379
   ```

**Option 2 — Railway / Render Managed Redis:**
- Add a Redis plugin/service in the same Railway/Render project and link its `REDIS_URL` (`redis://...`) to both Backend and WebSockets.

*(Backend and WebSockets MUST use the exact same `REDIS_URL` so Backend `PUBLISH flowboard:ws` reaches WebSockets `SUBSCRIBE flowboard:ws`.)*

---

### C. Cryptographic Secrets (`JWT_SECRET`, `REFRESH_SECRET`, `INTERNAL_WS_SECRET`)
In production (`NODE_ENV=production`), [apps/backend/src/config/env.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/config/env.ts) and [apps/websockets/src/config/env.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/config/env.ts) **crash at startup** if any secret is `< 32` characters or uses a dev placeholder.

Run this command **3 separate times** in PowerShell/terminal to generate 3 different 64-character hex secrets:
```bash
bun -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```
- **Output 1** → `JWT_SECRET` (paste into **both** Backend and WebSockets)
- **Output 2** → `REFRESH_SECRET` (paste into **Backend only**)
- **Output 3** → `INTERNAL_WS_SECRET` (paste into **both** Backend and WebSockets)

---

### D. Email / SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`)
In production, FlowBoard rejects silent console OTP logging — real SMTP credentials are required for signup OTPs, password resets, and org invites.

**Using Gmail SMTP (free, fastest for portfolio projects):**
1. Go to your Google Account → **Security** → turn ON **2-Step Verification**.
2. Search **"App passwords"** in your Google Account settings (or visit `myaccount.google.com/apppasswords`).
3. Create an app password named `FlowBoard` → Google gives you a 16-character code like `abcd efgh ijkl mnop`.
4. Set:
   - `SMTP_HOST=smtp.gmail.com`
   - `SMTP_PORT=587`
   - `SMTP_USER=yourgmail@gmail.com`
   - `SMTP_PASS=abcdefghijklmnop` *(16 chars without spaces)*
   - `EMAIL_FROM=FlowBoard <yourgmail@gmail.com>`

---

### E. Google OAuth (`GOOGLE_CLIENT_ID` & `VITE_GOOGLE_CLIENT_ID`) — *Optional*
*(Leave blank if you only want email/password + OTP login; Google Sign-In button only renders when `VITE_GOOGLE_CLIENT_ID` is set.)*

1. Open [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services** → **Credentials**.
2. Configure **OAuth consent screen** (External, Testing or Published, add your email as test user if in Testing mode).
3. Click **Create Credentials → OAuth client ID → Web application**.
4. Under **Authorized JavaScript origins**, add:
   - `http://localhost:5173` (local dev)
   - `https://your-app.vercel.app` (your live Vercel frontend domain)
5. Copy the **Client ID** (`xxxxxxxx.apps.googleusercontent.com`) into **both**:
   - Backend: `GOOGLE_CLIENT_ID`
   - Frontend: `VITE_GOOGLE_CLIENT_ID`

---

## 3. Exact Copy-Paste Variables Per Service

### Service 1: Frontend (`apps/frontend` on Vercel)
> Reminder: **Root Directory = `apps/frontend`**, Build = `bun run build`, Output = `dist`.

```env
VITE_API_URL=https://flowboard-backend.onrender.com
VITE_WS_URL=wss://flowboard-ws.onrender.com
VITE_GOOGLE_CLIENT_ID=1234567890-abcdef.apps.googleusercontent.com
```
- **No trailing slashes** on `VITE_API_URL` or `VITE_WS_URL`.
- Must use `https://` and `wss://` (browsers block `http://` and `ws://` mixed content on an HTTPS Vercel site).
- If you change any `VITE_*` variable later, trigger a **Redeploy** in Vercel because Vite embeds them during `vite build`.

---

### Service 2: Backend (`apps/backend` on Render / Railway / Fly)
> Reminder: **Root Directory = `.` (repo root)**, Dockerfile = `apps/backend/Dockerfile`.

```env
NODE_ENV=production
PORT=3001

DATABASE_URL=postgresql://user:pass@ep-xxxx.aws.neon.tech/neondb?sslmode=require
REDIS_URL=rediss://default:your_upstash_pass@your-db.upstash.io:6379

JWT_SECRET=<64-char-hex-output-1>
REFRESH_SECRET=<64-char-hex-output-2>
INTERNAL_WS_SECRET=<64-char-hex-output-3>

FRONTEND_URL=https://your-app.vercel.app
COOKIE_SECURE=true
WS_INTERNAL_URL=https://flowboard-ws.onrender.com

SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=yourgmail@gmail.com
SMTP_PASS=your16charapppassword
EMAIL_FROM=FlowBoard <yourgmail@gmail.com>

GOOGLE_CLIENT_ID=1234567890-abcdef.apps.googleusercontent.com
```

**Why `COOKIE_SECURE=true` matters here:**  
In [apps/backend/src/lib/tokens.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/tokens.ts#L44-L50), when `COOKIE_SECURE=true`, Express sets `secure: true` and `sameSite: "none"` on the refresh cookie. Without that, browsers drop the refresh cookie when Vercel (`vercel.app`) calls Render/Railway (`onrender.com`), logging users out on refresh.

---

### Service 3: WebSockets (`apps/websockets` on Render / Railway / Fly)
> Reminder: **Root Directory = `.` (repo root)**, Dockerfile = `apps/websockets/Dockerfile`.

```env
NODE_ENV=production
WS_PORT=3002
PORT=3002

DATABASE_URL=postgresql://user:pass@ep-xxxx.aws.neon.tech/neondb?sslmode=require
REDIS_URL=rediss://default:your_upstash_pass@your-db.upstash.io:6379

JWT_SECRET=<exact-same-64-char-hex-output-1-as-backend>
INTERNAL_WS_SECRET=<exact-same-64-char-hex-output-3-as-backend>
```

> [!IMPORTANT]
> **Notice `PORT=3002` + `WS_PORT=3002`:** [apps/websockets/src/config/env.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/config/env.ts#L25) listens on `WS_PORT` (default `3002`). Setting `PORT=3002` alongside `WS_PORT=3002` tells Render/Railway's proxy to route traffic to port `3002` cleanly. Notice WebSockets does **not** need `REFRESH_SECRET`, `SMTP_*`, `FRONTEND_URL`, or `GOOGLE_CLIENT_ID`.

---

## 4. Recommended Deploy Order (Avoids URL Chicken-and-Egg)

Because services reference each other's URLs, deploy in this exact order:

1. **Create Neon DB + Upstash Redis** and copy `DATABASE_URL` and `REDIS_URL`. Run `prisma migrate deploy` locally once.
2. **Generate 3 secrets + Gmail App Password.**
3. **Deploy WebSockets (`apps/websockets`)** first → copy its public URL (e.g. `https://flowboard-ws.onrender.com`).
4. **Deploy Backend (`apps/backend`)** second with `WS_INTERNAL_URL=https://flowboard-ws.onrender.com` and a temporary `FRONTEND_URL=http://localhost:5173` → copy its public URL (e.g. `https://flowboard-backend.onrender.com`).
5. **Deploy Frontend (`apps/frontend` on Vercel)** third with `VITE_API_URL` and `VITE_WS_URL=wss://flowboard-ws.onrender.com` → copy your Vercel URL (e.g. `https://flowboard.vercel.app`).
6. **Final Update:**
   - Set Backend `FRONTEND_URL=https://flowboard.vercel.app` (triggers quick restart/redeploy on Backend).
   - Add `https://flowboard.vercel.app` to Google Cloud Console → **Authorized JavaScript origins** (if using Google Sign-In).
7. **Verify health endpoints:**
   - Open `https://your-backend/health` → `{"status":"ok",...}`
   - Open `https://your-ws/health` → `{"status":"ok","service":"websockets"}`
   - Open `https://your-vercel-app` → sign up, receive OTP email, open a board, and verify the WS badge turns **connected**.
