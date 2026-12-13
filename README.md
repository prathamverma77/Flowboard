# FlowBoard

A real-time, multi-tenant collaborative Kanban board for teams—built to organize projects, track tasks, and see every teammate's updates live without refreshing.

---

## What It Does

FlowBoard brings together team workspaces, structured issue tracking, and live collaboration in one clean monorepo:

- **Workspaces & Role-Based Teams:** Create organizations, invite teammates via email links, and manage `OWNER`, `ADMIN`, and `MEMBER` permissions.
- **Interactive Kanban Boards:** Create project boards with customizable columns and drag-and-drop reordering for both cards and columns.
- **Project Tracking:** Assign teammates, set priorities (`LOW` to `URGENT`) and due dates, tag issues with custom org labels, filter/search tasks, comment, and track board activity history.
- **Live Collaboration & Notifications:** View online teammate avatars on the board, live dragging and typing indicators, instant board sync across open tabs, and real-time in-app notifications.
- **Modern Authentication:** Email/password signup with 6-digit OTP verification, password reset, Google Sign-In, and rotating access/refresh sessions.

---

## How It Works (At a Glance)

1. **Create an account** via email + OTP verification or Google Sign-In.
2. **Set up an organization** and invite teammates with a tokenized invite link.
3. **Spin up Kanban boards** with columns, labels, assignees, priorities, and due dates.
4. **Collaborate in real time**—moves, edits, comments, presence, and notifications sync live over WebSockets.

---

## Project Structure & Stack

Built as a **Bun + Turborepo** TypeScript monorepo:

- **`apps/frontend`** — React 19, Vite, Tailwind CSS v4, React Router (`:5173`)
- **`apps/backend`** — Express 5, Zod, JWT, Nodemailer REST API (`:3001`)
- **`apps/websockets`** — WebSocket (`ws`) server for live rooms, presence & notifications (`:3002`)
- **`packages/db`** — Shared Prisma ORM schema & PostgreSQL client
- **`docker-compose.yml`** — Containerizes `frontend` (Nginx), `backend`, `websockets`, and `redis`

---

## Quick Start

### Option 1: Run with Docker

```powershell
# 1. Create your Docker env file and add your DATABASE_URL & secrets
cp .env.docker.example .env.docker

# 2. Build and start all services (frontend, backend, websockets, redis)
docker compose up --build
```

Open **`http://localhost:5173`** in your browser.

### Option 2: Run Locally with Bun

```powershell
# 1. Install dependencies
bun install

# 2. Generate Prisma client (after setting DATABASE_URL in packages/db/.env)
bun --cwd packages/db run generate

# 3. Start frontend, backend, and websockets together
bun run dev
```

---

## Documentation

- [High-Level Design (HLD)](./md/HLD.md)
- [Low-Level Design (LLD)](./md/LLD.md)
- [Docker Setup Guide](./md/docker_implementation.md)

---

## Built By

**Pratham Verma** — [Portfolio](https://pratham-portfolio-sooty.vercel.app/)
