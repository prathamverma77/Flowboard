# FlowBoard — High-Level Design (HLD)

> **Purpose:** Bird's-eye architectural blueprint of **FlowBoard**, a multi-tenant, real-time collaborative Kanban SaaS application organized as a **Bun + Turborepo** monorepo.

---

## 1. System Overview & Monorepo Topology

FlowBoard separates presentation, transactional REST APIs, stateful WebSocket rooms, and database access into distinct workspace packages:

```text
FlowBoard/
├── apps/
│   ├── frontend/       # React 19 + Vite 6 + Tailwind CSS v4 SPA (:5173)
│   ├── backend/        # Express 5 + Zod + Prisma REST API (:3001)
│   └── websockets/     # Node HTTP + ws Real-time & Internal Push Server (:3002)
└── packages/
    └── db/             # Shared Prisma Schema & Client ("db" workspace package)
```

| Layer | Technology | Port (Dev) | Primary Responsibility |
| :--- | :--- | :--- | :--- |
| **Client SPA** | React 19, Vite, Tailwind v4, React Router v7 | `5173` | Kanban UI, auth flows, drag-and-drop, WS state sync, single-flight token refresh |
| **REST API** | Express 5, TypeScript, Zod, JWT, Bcrypt, Nodemailer | `3001` | Source of truth for all writes, RBAC checks, OTP/OAuth, emails, triggers WS push |
| **Real-time Tier** | Node `http` + `ws` (`noServer: true`) | `3002` | Authenticated board rooms, rich user presence, live notifications, typing/dragging relays |
| **Database** | PostgreSQL (Neon) + Prisma ORM | `5432` | ACID relational persistence for users, orgs, boards, issues, logs, and notifications |

---

## 2. System Context & Component Architecture

```mermaid
flowchart LR
    Browser["Browser Client (React SPA :5173)"]
    Google["Google Identity Services"]
    API["REST API Server (Express 5 :3001)"]
    WS["WebSocket & Push Server (ws :3002)"]
    DB[("Neon PostgreSQL")]
    SMTP["SMTP Mail Server (Nodemailer)"]

    Browser -->|"HTTPS + Bearer JWT + HttpOnly Cookie"| API
    Browser <-->|"WebSocket + JWT Query (?token=...)"| WS
    Browser -->|"OAuth ID Token"| Google
    API -->|"Verify ID Token"| Google
    API -->|"Prisma ORM Queries"| DB
    WS -->|"Handshake User & Board Access Check"| DB
    API -->|"Transactional Emails (OTP, Welcome, Invite)"| SMTP
    API -->|"POST /internal/broadcast (x-internal-secret)"| WS
```

---

## 3. Core Architectural Decisions & Why

### 3.1 Dual-Token Authentication (`Access JWT` + `HttpOnly Refresh Cookie`)
- **Access Token (15m):** Returned in JSON and sent via `Authorization: Bearer <token>` on REST calls and `?token=<token>` on WebSocket upgrades. Short lifespan limits blast radius if leaked.
- **Refresh Token (7d):** Stored in an `HttpOnly`, `SameSite` cookie (`flowboard_refresh_token`) AND hashed (`SHA-256`) inside PostgreSQL (`RefreshToken` table).
- **Rotation & Revocation:** Calling `POST /refresh` deletes the old DB row and issues a fresh pair; `POST /logout` or `POST /reset-password` revokes stored refresh tokens server-side.

### 3.2 Server-Authoritative Real-Time Broadcasts (No Client Spoofing)
- **Why not let clients emit `issue:moved` directly over WS?** A malicious client could send fake `issue:deleted` or `issue:moved` frames to teammates without ever hitting Postgres or passing RBAC checks.
- **Design:**
  1. Clients send **REST requests** (`POST /issue`, `PUT /issue/move`, etc.) to `apps/backend`.
  2. `apps/backend` runs Zod validation + RBAC guards + Prisma persistence.
  3. Immediately after commit, `apps/backend` sends a non-blocking HTTP push (`POST /internal/broadcast` authenticated with `x-internal-secret`) to `apps/websockets`.
  4. `apps/websockets` **rejects** any DB mutation events coming from client sockets, allowing clients to send **only** room lifecycle (`join_board`, `leave_board`) and ephemeral UI signals (`issue:dragging`, `comment:typing`).

### 3.3 Multi-Tenant Organization RBAC
- Every workspace resource (`Board` ➔ `Section` ➔ `Issue` ➔ `Comment`, plus `Label` and `Invitation`) ultimately rolls up to an `Organization`.
- Authorization is enforced at **organization membership level** (`OWNER`, `ADMIN`, `MEMBER`) via `Membership(userId, orgId)`, avoiding fragile per-card permission duplication.

### 3.4 Single App-Wide WebSocket + Dual Room Routing
- Frontend opens **one** persistent WebSocket connection in `RealtimeContext` whenever authenticated.
- `apps/websockets` tracks two maps simultaneously:
  - **`userSockets` (`userId ➔ sockets`):** Delivers `notification:new` across any open tab (even on `/orgs` or `/boards`).
  - **`rooms` (`boardId ➔ sockets`):** Delivers board presence (`room_state`, `user_joined`, `user_left`), board mutations, and typing/dragging indicators.

---

## 4. End-to-End Sequence Flows

### 4.1 Signup, OTP Verification & Silent Refresh Flow

```mermaid
sequenceDiagram
    actor U as User
    participant FE as Frontend SPA
    participant API as REST API (:3001)
    participant DB as PostgreSQL
    participant Mail as SMTP Mailer

    U->>FE: Submit Signup (email, password, name)
    FE->>API: POST /signup
    API->>DB: Save unverified User + hashed 6-digit OtpCode (10m TTL)
    API->>Mail: Send Verification OTP Email
    API-->>FE: 201 { needsVerification: true }

    U->>FE: Enter 6-digit OTP
    FE->>API: POST /verify-otp
    API->>DB: Validate OtpCode hash & attempts, set isVerified=true, delete OTP
    API->>Mail: Send Welcome Email (non-blocking)
    API->>DB: Store hashed RefreshToken (7d)
    API-->>FE: 200 { token (15m), user } + Set-Cookie (HttpOnly refresh)

    Note over FE,API: 15 minutes later...
    FE->>API: GET /boards (expired access token)
    API-->>FE: 401 Unauthorized
    FE->>API: POST /refresh (with HttpOnly cookie)
    API->>DB: Rotate RefreshToken row
    API-->>FE: 200 { token: newAccessToken } + new Cookie
    FE->>API: Retry GET /boards with new token
    API-->>FE: 200 { boards }
```

### 4.2 Server-Authoritative Board Mutation & Presence Flow

```mermaid
sequenceDiagram
    actor A as User A (Tab 1)
    actor B as User B (Tab 2)
    participant API as REST API (:3001)
    participant DB as PostgreSQL
    participant WS as WebSockets (:3002)

    A->>WS: WS Connect (?token=JWT)
    WS->>DB: Load PresenceUser (id, email, name, avatarUrl)
    A->>WS: { type: "join_board", boardId }
    WS->>DB: canAccessBoard(userId, boardId)
    WS-->>A: { type: "room_state", users: [UserA, UserB] }
    WS-->>B: { type: "user_joined", user: UserA }

    A->>WS: { type: "issue:dragging", boardId, issueId, isDragging: true }
    WS-->>B: { type: "issue:dragging", issueId, isDragging: true, user: UserA }

    A->>API: PUT /issue/move { issueId, toSectionId, prevIssueId, nextIssueId }
    API->>DB: RBAC check + Fractional position update + ActivityLog
    API-->>A: 200 { issue }
    API->>WS: POST /internal/broadcast { kind: "board_event", type: "issue:moved", ... }
    WS-->>A: { type: "issue:moved", boardId, userId, data }
    WS-->>B: { type: "issue:moved", boardId, userId, data }
```

### 4.3 Tokenized Workspace Invitation Flow

```mermaid
sequenceDiagram
    actor Admin as Org Admin
    actor Invitee as Invited Teammate
    participant API as REST API (:3001)
    participant DB as PostgreSQL
    participant Mail as SMTP Mailer

    Admin->>API: POST /invite { email, orgId, role }
    API->>DB: Revoke prior PENDING invites + save SHA-256(token) (7d TTL)
    API->>Mail: Email link (FRONTEND_URL/invite?token=RAW_TOKEN)
    Invitee->>API: POST /accept { token } (signed in with matching email)
    API->>DB: Verify status=PENDING, not expired, email match -> create Membership
    API-->>Invitee: 200 { membership }
```

---

## 5. Security & Trust Boundaries

| Boundary | Enforcement Mechanism |
| :--- | :--- |
| **HTTP Headers & Transport** | `helmet()` security headers, strict `cors({ origin: env.FRONTEND_URL, credentials: true })`, JSON body cap (`1mb`). |
| **Brute-Force & Spam Protection** | 3 rate limiters: `apiLimiter` (120 req/min), `authLimiter` (20 req/15m), `otpLimiter` (5 req/15m on `/signup`, `/resend-otp`, `/forgot-password`, `/invite`). |
| **Input Validation** | Every body and query payload parsed through strict Zod schemas (`parseInput`) before hitting DB logic. |
| **Tenant Isolation** | `requireOrgRole`, `requireBoardAccess`, `requireSectionAccess`, `requireIssueAccess`, `requireCommentAccess` block cross-tenant access with `403`. |
| **Internal WS Push Security** | `POST /internal/broadcast` requires `x-internal-secret` verified with constant-time `crypto.timingSafeEqual` and a 1 MB payload limit. |
| **Fault Isolation** | Activity logging, emails, notifications, and WS HTTP pushes are non-blocking—transient failures in side effects do not break core REST mutations. |

---

## 6. Current Limitations & Planned Evolution (Docker + Redis)

Right now, FlowBoard runs cleanly on **single instances** of `backend` and `websockets`:

| Current State | Limitation at Scale | Planned Upgrade (Next Milestone) |
| :--- | :--- | :--- |
| **In-memory WS rooms** (`Map` in `roomManager.ts`) & HTTP push to one `WS_INTERNAL_URL` | Multiple WS server instances cannot see each other's connected sockets | **Redis Pub/Sub** (`PUBLISH board:<id>` / `user:<id>`) across all WS replicas |
| **In-memory Rate Limiter** (`express-rate-limit` default store) | Counters reset on restart and are per-process | **Redis Store** (`rate-limit-redis`) shared across backend replicas |
| **Uncached Read Queries** (`GET /boards` 5-table join, `requireOrgRole`) | Repeated DB round-trips to Neon on every board load & RBAC check | **Redis Cache-Aside** with TTL + explicit invalidation on mutations |
| **Manual 3-Terminal Startup** | Host OS / runtime differences between dev & prod | **Docker + `docker-compose.yml`** (`backend`, `websockets`, `frontend`, `redis`) |
