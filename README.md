# FlowBoard

**Live App:** [flowboard-five-kappa.vercel.app](https://flowboard-five-kappa.vercel.app/)

A real-time, multi-tenant collaborative Kanban board for teams—built to organize projects, track tasks, and sync every teammate's updates live without refreshing.

> *(Note: Backend and WebSocket services run on Render's free tier, so the very first request after idle may take ~30–50 seconds to wake up.)*

---

## Key Features

- **Workspaces & Role-Based Teams:** Create organizations, invite teammates via tokenized email links, and manage `OWNER`, `ADMIN`, and `MEMBER` permissions.
- **Interactive Kanban Boards:** Drag and drop cards across columns and reorder columns smoothly using fractional indexing.
- **Issue Tracking:** Assign teammates, set priorities (`LOW` to `URGENT`) and due dates, tag issues with custom workspace labels, filter/search boards, comment, and inspect activity logs.
- **Real-Time Collaboration:** See online teammates on the board, live dragging and typing indicators, instant board updates via WebSockets + Redis Pub/Sub, and live in-app notifications.
- **Authentication & Security:** Email/password signup with 6-digit OTP verification, password reset, Google Sign-In, rotating access/refresh cookies, and Redis-backed rate limiting.

---

## How It Works

1. **Sign up or sign in** with email + OTP verification or Google OAuth.
2. **Create an organization** and invite teammates by email.
3. **Create Kanban boards** with columns, labels, assignees, priorities, and due dates.
4. **Collaborate live**—card moves, edits, comments, presence, and notifications sync across open clients in real time.

---

## Tech Stack & Monorepo Structure

Built as a **Bun + Turborepo** TypeScript monorepo:

| Package / App | Stack | Role |
|---|---|---|
| **`apps/frontend`** | React 19, Vite, Tailwind CSS v4, React Router | Web client (`:5173`) |
| **`apps/backend`** | Express 5, Zod, JWT, Nodemailer, ioredis | REST API, auth, caching & rate limiting (`:3001`) |
| **`apps/websockets`** | Node `http` + `ws`, ioredis | Real-time board rooms, presence & notifications (`:3002`) |
| **`packages/db`** | Prisma ORM + PostgreSQL adapter | Shared database schema & client |

### Production Deployment
- **Frontend:** Vercel (`apps/frontend`)
- **Backend & WebSockets:** Render (multi-stage Docker images from `apps/backend/Dockerfile` & `apps/websockets/Dockerfile`)
- **Database & Cache:** Neon PostgreSQL + Upstash Redis (caching, rate limiting, and Pub/Sub)

---

## Quick Start (Local Development)

### Option 1: Run Locally with Bun

```powershell
# 1. Install workspace dependencies
bun install

# 2. Configure .env files in apps/backend, apps/websockets, and apps/frontend
# (See md/deployment_env_guide.md for required variables)

# 3. Generate Prisma Client
bun run --cwd packages/db generate

# 4. Start frontend, backend, and websockets together
bun run dev
```

### Option 2: Run Full Stack with Docker

```powershell
# 1. Copy Docker env template and fill in DATABASE_URL, secrets, and SMTP config
cp .env.docker.example .env.docker

# 2. Build and start frontend (Nginx), backend, websockets, and local Redis
docker compose --env-file .env.docker up --build
```

Open **`http://localhost:5173`** in your browser.

---

## Documentation

- [High-Level Design (HLD)](./md/HLD.md)
- [Low-Level Design (LLD)](./md/LLD.md)
- [Redis Flow Walkthrough](./md/redis_flow_walkthrough.md)
- [Docker Setup Guide](./md/docker_implementation.md)
- [Production Deployment Reference](./md/production_deployment.md)

---

## Built By

**Pratham Verma** — [Portfolio](https://pratham-portfolio-sooty.vercel.app/)
