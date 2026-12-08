# FlowBoard v2: Pro-SaaS Backend & WebSockets Upgrade Roadmap

> **Purpose of this document:** A phase-by-phase product and architecture plan to elevate FlowBoard from an MVP CRUD app into a secure, feature-complete **Pro-SaaS collaborative platform** (`apps/backend`, `apps/websockets`, and `packages/db`).  
> *Note: This document defines **what** we are building in each phase and **why**. Per-file implementation code guides will be created separately phase-by-phase.*

---

## Architecture Overview (Target State)

```mermaid
flowchart LR
    Client["Frontend Client"] -->|"HTTPS + JWT + Cookies"| API["REST API :3001 (Helmet, CORS, Rate Limit, Zod, RBAC)"]
    API -->|"Prisma ORM"| DB[("Neon PostgreSQL")]
    API -->|"Transactional Emails"| Mailer["Email Service (Nodemailer / SMTP)"]
    API -->|"Verified Mutations (Internal Push)"| WS["WebSocket Server :3002"]
    Client <-->|"Authenticated WS (Rich Presence + Live Events)"| WS
    Google["Google Identity"] -->|"ID Token"| API
```

---

## Phase 1: Security Hardening & Tenant Authorization
*Goal: Close every authorization gap and establish clean request validation before adding new features.*

### 1.1 Multi-Tenant RBAC & Resource Ownership Guards
- **Organization Membership Guard (`requireOrgRole`):** Verify `req.userId` belongs to the target `orgId` and holds the required role (`OWNER`, `ADMIN`, `MEMBER`).
  - `OWNER` only: Delete organization, transfer ownership.
  - `OWNER` / `ADMIN`: Invite/remove members, change member roles, delete boards, manage org labels.
  - `MEMBER`+: Create/edit boards, sections, issues, and comments.
- **Board / Resource Ownership Guard (`requireBoardAccess`):** Any endpoint receiving `boardId`, `sectionId`, `issueId`, or `commentId` resolves its parent `orgId` and blocks non-members with `403 Forbidden`.
- **Author-Only Edits:** Only the comment author (or org `OWNER`/`ADMIN`) can edit/delete a comment.

### 1.2 Input Validation & Clean Error Handling
- **`zod` Request Validation Middleware:** Validate `req.body`, `req.query`, and `req.params` with reusable schemas so invalid payloads return structured `400` field errors instead of Prisma `500` crashes.
- **Centralized Error Handler Middleware:** Catch unhandled errors and Prisma error codes (`P2025` Not Found, `P2002` Unique Conflict) consistently in one place.

### 1.3 HTTP & Token Security
- **`helmet`:** Set secure HTTP response headers automatically.
- **Strict `cors`:** Restrict allowed origins to `process.env.FRONTEND_URL` (e.g., `http://localhost:5173` in dev) with credentials enabled.
- **Rate Limiting (`express-rate-limit`):** Protect `/signup`, `/signin`, `/verify-otp`, `/resend-otp`, `/forgot-password`, and `/invite` against brute-force and email spam.
- **Strict `JWT_SECRET` + Refresh Token Flow:** Fail server startup if `JWT_SECRET` is missing in production; issue short-lived Access Tokens (`15m`–`1h`) paired with `HttpOnly` Refresh Tokens (`7d`–`30d`) stored/revocable in DB (`RefreshToken` or session table) for real logout & session security.

---

## Phase 2: Pro Authentication (OTP + Welcome Emails + Google OAuth)
*Goal: Replace open signup/signin with verified accounts, passwordless Google login, and polished transactional emails.*

### 2.1 User & OTP Schema Upgrades
- **`User` updates:**
  - Make `password` optional (`String?`) so Google OAuth users don't need a password.
  - Add `googleId String? @unique`, `avatarUrl String?`, and `isVerified Boolean @default(false)`.
- **`OtpCode` model:** Stores `email`, hashed 6-digit `codeHash`, `purpose` (`SIGNUP_VERIFY | PASSWORD_RESET`), `expiresAt` (10 minutes), and `attempts` (lock out after 5 wrong tries).

### 2.2 Transactional Email Service (`mailer`)
- Integrate **Nodemailer** with **SMTP** (e.g., Gmail App Password / Brevo SMTP—no domain verification needed), with console logging fallback in local dev.
- **3 Core Email Templates:**
  1. **OTP Verification Email:** 6-digit code with clear expiry notice.
  2. **Welcome Email:** Sent once when a user verifies their email OR logs in via Google for the first time.
  3. **Password Reset Email:** 6-digit reset OTP.

### 2.3 Auth Flows
- **Email + Password + OTP Signup:**
  - `POST /signup` ➔ creates/updates unverified user ➔ hashes & saves 6-digit OTP ➔ emails OTP (does **not** log user in yet).
  - `POST /verify-otp` ➔ verifies OTP hash, expiry, and attempt count ➔ sets `isVerified = true` ➔ sends **Welcome Email** ➔ returns Access + Refresh tokens.
  - `POST /resend-otp` ➔ invalidates old OTP, issues new one (rate-limited).
  - `POST /signin` ➔ blocks unverified users (`403` with `needsVerification: true`) so frontend can smoothly prompt OTP entry.
- **Google OAuth (`POST /auth/google`):**
  - Verifies Google ID token using `google-auth-library`.
  - Extracts `email`, `name`, `picture`, and `googleId`.
  - If email already exists: links `googleId` + `avatarUrl` and logs in.
  - If new user: creates verified account (`isVerified: true`), sends **Welcome Email**, and issues tokens.
- **Forgot / Reset Password (`POST /forgot-password` & `POST /reset-password`):**
  - Reuses `OtpCode` (`PASSWORD_RESET`) so users can securely reset forgotten passwords.
- **User Profile (`GET /me` & `PATCH /me`):**
  - Fetch current user details and update `name` / `avatarUrl`.

---

## Phase 3: Real Team Collaboration & Tokenized Invitations
*Goal: Upgrade workspace invites and team management to match real SaaS tools like Linear and Notion.*

### 3.1 Tokenized Organization Invitations (Replacing Instant-Add)
- **Why Organization Invites:** Boards live inside organizations. Inviting at the organization level gives teammates access cleanly without duplicating permission tables.
- **`Invitation` model:** `id`, `email`, `orgId`, `role` (`ADMIN | MEMBER`), `token` (secure random hex/UUID), `invitedById`, `status` (`PENDING | ACCEPTED | REVOKED`), and `expiresAt` (e.g., 7 days).
- **Real Invite Flow:**
  - `POST /invite` (`OWNER`/`ADMIN` only) ➔ creates `Invitation` row ➔ sends an **Invite Email** containing a link (`FRONTEND_URL/invite?token=...`).
  - `GET /invitations?orgId=...` ➔ lets Admins view/manage pending invites and revoke them (`DELETE /invite/:id`).
  - `POST /accept` (`{ token }`) ➔ verifies token is valid, `PENDING`, and not expired, AND checks that the logged-in user's `email` matches `invitation.email` ➔ creates `Membership` in a transaction and marks invite `ACCEPTED`.

### 3.2 Team Member Management
- **`GET /organization/:orgId/members`:** Lists all members (`id`, `name`, `email`, `avatarUrl`, `role`, `joinedAt`) so boards and issue dropdowns can show real teammates.
- **`PATCH /membership/role`:** Allows `OWNER` (or `ADMIN` for `MEMBER`s) to promote/demote roles.
- **Last-Owner Protection:** Prevent the sole `OWNER` from leaving or being deleted without deleting the org or transferring ownership (`POST /organization/transfer-ownership`).

---

## Phase 4: Pro Kanban Capabilities (High-Value Features, Zero Bloat)
*Goal: Turn basic sticky-note cards into real project-tracking issues.*

### 4.1 Issue Ownership & Metadata
- **Assignee & Reporter (`assigneeId`, `reporterId` on `Issue`):**
  - Track who created an issue (`reporterId`) and who is responsible for it (`assigneeId`—validated to be a member of that board's org).
- **Labels / Tags (`Label` + `IssueLabel` models):**
  - Organization-scoped colored tags (e.g., `Bug`, `Feature`, `Backend`, `Urgent`) attachable to issues.
- **Due Dates (`dueDate DateTime?`):**
  - Optional deadline on issues for sprint tracking.
- **Priority (`LOW`, `MEDIUM`, `HIGH`, `URGENT`):**
  - Already in `schema.prisma`—expose in `POST /issue` and `PUT /issue`.

### 4.2 Persistent Drag-and-Drop Ordering (Fractional Indexing)
- Upgrade `Section.position` and `Issue.position` to `Float` (e.g., `1000`, `2000`, `3000`).
- When moving a card between two cards (`1000` and `2000`), assign `1500`—so moving or reordering a card **updates only 1 database row** instead of re-indexing the entire column.
- Add **`PUT /section/reorder`** so entire Kanban columns can also be dragged and saved in order.

### 4.3 Search, Filtering & Quick Board Stats
- Enhance `GET /boards` and `GET /issues` with clean query filters:
  - `?search=` (case-insensitive match on issue `title` / `description`)
  - `?priority=HIGH`
  - `?assigneeId=...`
  - `?labelId=...`
- Include `_count: { comments: true }` and `assignee` / `labels` summary on board responses so Kanban cards render rich previews in one request.

### 4.4 Activity / Audit Log
- **`ActivityLog` model:** `id`, `boardId`, `issueId?`, `userId`, `action` (e.g., `ISSUE_CREATED`, `ISSUE_MOVED`, `ISSUE_ASSIGNED`, `COMMENT_ADDED`), `metadata` (`Json`), `createdAt`.
- **Automatic Logging:** Helper called on key mutations so every board and issue has a real timeline (*"Pratham moved 'Setup OAuth' from To Do ➔ In Progress"*).
- **`GET /board/:boardId/activity` & `GET /issue/:issueId`:** Returns chronological activity history.

### 4.5 In-App Notifications
- **`Notification` model:** `id`, `userId`, `type` (`ISSUE_ASSIGNED`, `COMMENT_ADDED`, `ORG_INVITE`), `title`, `message`, `link`, `isRead`, `createdAt`.
- **Endpoints:** `GET /notifications` (unread + recent) and `PATCH /notifications/read` (mark one or all read).

---

## Phase 5: Production WebSockets Upgrade (`apps/websockets`)
*Goal: Make real-time collaboration trustworthy, rich, and aware of backend updates.*

### 5.1 Rich User Presence (Names & Avatars, Not Raw IDs)
- On WS handshake / `join_board`, load the user's `{ id, name, email, avatarUrl }` from Postgres once.
- Broadcast rich user objects in `room_state` and `user_joined` so the frontend can immediately render teammate avatar stacks with tooltips.

### 5.2 Server-Authoritative Broadcasts (Backend ➔ WebSockets Push)
- **Why:** Currently the frontend sends WS broadcasts after REST calls succeed, meaning a user could spoof a fake `issue:moved` event without modifying Postgres.
- **How (Simple & Clean):**
  - Expose an internal, secret-protected HTTP endpoint on `apps/websockets` (e.g., `POST /internal/broadcast` authenticated with `INTERNAL_WS_SECRET`), OR use Redis Pub/Sub if scaling horizontally later.
  - `apps/backend` calls a non-blocking `emitRealtimeEvent(boardId, actorUserId, type, data)` helper right after Prisma commits changes.
  - Clients become **listen-only** for DB mutations (`section:*`, `issue:*`, `comment:*`, `board:updated`).

### 5.3 Live Notifications & Ephemeral Collaboration Events
- **User-Targeted Channel:** Track `userSockets` (`Map<userId, Set<AuthenticatedSocket>>`) in `apps/websockets` so when someone is assigned an issue or invited, `notification:new` pushes to them in real time—even if they aren't viewing that specific board.
- **Ephemeral Client Events (No DB write):**
  - `issue:dragging` (shows teammates which card is currently being dragged by whom).
  - `comment:typing` (shows *"Pratham is typing..."* inside an open issue modal).

---

## What We Intentionally Skip (Avoiding Unnecessary Bloat)
To keep FlowBoard fast to build, maintain, and deploy:
- **No Microservice Split / Kafka:** Keeping one Express REST API + one `ws` server + internal push endpoint (with optional Redis later) is clean and zero-ops.
- **No Overengineered GraphQL / CQRS:** REST + Zod + Prisma is faster and cleaner for this domain.
- **No Billing / Stripe / Multi-OAuth Matrix:** Email + OTP + Google OAuth covers 99% of real SaaS auth needs cleanly.
- **No Per-Board Guest Permissions (for now):** Organization-level RBAC covers workspace teams cleanly without messy dual-permission bugs.

---

## Recommended Implementation Sequence
1. **Phase 1** (Security, Zod, RBAC Guards) ➔ locks down every existing route.
2. **Phase 2** (Schema v2 + Mailer + OTP + Welcome Email + Google OAuth) ➔ upgrades the entire auth experience.
3. **Phase 3** (Tokenized Invites + Member/Role Management) ➔ enables real multi-user workspace onboarding.
4. **Phase 4** (Assignees, Labels, Fractional Ordering, Search, Activity Log, Notifications) ➔ turns cards into pro Kanban tasks.
5. **Phase 5** (Rich Presence + Server-Authoritative WS Push + Live Notifications) ➔ completes the real-time engine.
