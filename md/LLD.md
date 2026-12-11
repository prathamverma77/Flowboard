# FlowBoard — Low-Level Design (LLD)

> **Purpose:** Code-level technical reference covering the exact PostgreSQL/Prisma schema, backend request pipeline, RBAC permission matrix, API contracts, fractional indexing, WebSocket internals, and frontend state synchronization.

---

## 1. Database Design (`packages/db/prisma/schema.prisma`)

### 1.1 Entity-Relationship Diagram

```mermaid
erDiagram
    User ||--o{ Membership : holds
    Organization ||--o{ Membership : has
    Organization ||--o{ Board : owns
    Organization ||--o{ Invitation : issues
    Organization ||--o{ Label : defines
    User ||--o{ Invitation : sends
    User ||--o{ RefreshToken : owns
    User ||--o{ Notification : receives
    Board ||--o{ Section : contains
    Board ||--o{ Issue : contains
    Board ||--o{ ActivityLog : tracks
    Section ||--o{ Issue : groups
    User ||--o{ Issue : reports
    User ||--o{ Issue : assigned_to
    Issue ||--o{ Comment : has
    User ||--o{ Comment : writes
    Issue ||--o{ IssueLabel : tagged_with
    Label ||--o{ IssueLabel : applied_to
    Issue ||--o{ ActivityLog : logs
    User ||--o{ ActivityLog : triggers
```

### 1.2 Enums & Models Summary (14 Models, 6 Enums)

| Enum | Values |
| :--- | :--- |
| `Role` | `OWNER`, `ADMIN`, `MEMBER` |
| `Priority` | `LOW`, `MEDIUM`, `HIGH`, `URGENT` |
| `OtpPurpose` | `SIGNUP_VERIFY`, `PASSWORD_RESET` |
| `InviteStatus` | `PENDING`, `ACCEPTED`, `REVOKED` |
| `ActivityAction` | `ISSUE_CREATED`, `ISSUE_UPDATED`, `ISSUE_MOVED`, `ISSUE_ASSIGNED`, `COMMENT_ADDED`, `SECTION_CREATED`, `SECTION_DELETED` |
| `NotificationType` | `ISSUE_ASSIGNED`, `COMMENT_ADDED`, `ORG_INVITE` |

| Model | Key Columns | Indexes / Constraints | Cascade Behavior |
| :--- | :--- | :--- | :--- |
| `User` | `id`, `email`, `name?`, `password?`, `googleId?`, `avatarUrl?`, `isVerified` | `@unique(email)`, `@unique(googleId)` | Deleting user cascades memberships, comments, refreshTokens, notifications, activities |
| `Organization` | `id`, `name`, `description?` | Primary key `id` | Deleting org cascades boards, memberships, invitations, labels |
| `Membership` | `id`, `userId`, `orgId`, `role` | `@@unique([userId, orgId])`, `@@index([orgId])` | Cascade on User / Organization delete |
| `Board` | `id`, `title`, `orgId` | `@@index([orgId])` | Cascade on Organization delete |
| `Section` | `id`, `title`, `position (Float @default(1000))`, `boardId` | `@@index([boardId])` | Cascade on Board delete |
| `Issue` | `id`, `title`, `description?`, `position (Float @default(1000))`, `priority`, `dueDate?`, `boardId`, `sectionId`, `reporterId?`, `assigneeId?` | `@@index([boardId])`, `@@index([sectionId, position])`, `@@index([assigneeId])` | Cascade on Board/Section; `SetNull` if Reporter/Assignee deleted |
| `Comment` | `id`, `content`, `issueId`, `userId` | `@@index([issueId])`, `@@index([userId])` | Cascade on Issue/User delete |
| `RefreshToken` | `id`, `tokenHash`, `userId`, `expiresAt` | `@unique(tokenHash)`, `@@index([userId])` | Cascade on User delete |
| `OtpCode` | `id`, `email`, `codeHash`, `purpose`, `attempts`, `expiresAt` | `@@index([email, purpose])` | Standalone; deleted on verify/expiry/lockout |
| `Invitation` | `id`, `email`, `orgId`, `role`, `tokenHash`, `invitedById`, `status`, `expiresAt` | `@unique(tokenHash)`, `@@index([orgId, status])`, `@@index([email])` | Cascade on Organization/Inviter delete |
| `Label` | `id`, `name`, `color`, `orgId` | `@@unique([orgId, name])`, `@@index([orgId])` | Cascade on Organization delete |
| `IssueLabel` | `issueId`, `labelId` | `@@id([issueId, labelId])`, `@@index([labelId])` | Cascade on Issue/Label delete |
| `ActivityLog` | `id`, `boardId`, `issueId?`, `userId`, `action`, `metadata (Json?)` | `@@index([boardId, createdAt])`, `@@index([issueId, createdAt])` | Cascade on Board/User; `SetNull` on Issue delete |
| `Notification` | `id`, `userId`, `type`, `title`, `message`, `link?`, `isRead` | `@@index([userId, isRead, createdAt])` | Cascade on User delete |

---

## 2. Backend Low-Level Design (`apps/backend`)

### 2.1 Middleware & Request Execution Pipeline

Registered in [index.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/index.ts):
1. `helmet()` — sets security HTTP headers.
2. `cors({ origin: env.FRONTEND_URL, credentials: true })` — enables cross-origin cookies.
3. `express.json({ limit: "1mb" })` & `cookieParser()`.
4. `apiLimiter` — global 120 req/min cap.
5. Route-specific rate limiters (`authLimiter`: 20 req/15m, `otpLimiter`: 5 req/15m).
6. `authMiddleware` — verifies `Bearer <JWT>` and attaches `req.userId`.
7. `parseInput(zodSchema, req.body | req.query)` — throws `ZodError` on bad payloads.
8. Authorization helpers ([authorize.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/middleware/authorize.ts)) — walks parent foreign keys (`comment ➔ issue ➔ board ➔ org` or `section ➔ board ➔ org`) and checks `Membership.role`.
9. Prisma mutation + side effects (`logActivity`, `notifyUser`, `emitBoardEvent`).
10. `errorHandler` (registered last) — maps `AppError` (custom status), `ZodError` (`400` with field details), Prisma `P2002` (`409`), `P2025` (`404`), `P2003` (`400`), or fallback `500`.

### 2.2 RBAC Permission Matrix

| Action / Resource | `OWNER` | `ADMIN` | `MEMBER` | Special Rule |
| :--- | :---: | :---: | :---: | :--- |
| Delete Organization (`DELETE /organization`) | Yes | No | No | `OWNER` only |
| Transfer Ownership (`POST /organization/transfer-ownership`) | Yes | No | No | Old `OWNER` becomes `ADMIN` |
| Change Member Role (`PATCH /membership/role`) | Yes | No | No | Cannot change own role |
| Send / View / Revoke Invites | Yes | Yes | No | `POST /accept` requires email match |
| Remove Member (`DELETE /membership`) | Yes | `MEMBER` only | Self only | `OWNER` cannot leave; only `OWNER` removes `ADMIN` |
| Delete Board (`DELETE /board`) & Delete Label (`DELETE /label/:id`) | Yes | Yes | No | — |
| Create/Edit Board, Sections, Issues, Labels | Yes | Yes | Yes | Assignee & labels must belong to same `orgId` |
| Edit Comment (`PUT /comment`) | Author only | Author only | Author only | Strictly `comment.userId === userId` |
| Delete Comment (`DELETE /comment`) | Yes | Yes | Author only | Author OR `OWNER`/`ADMIN` |

### 2.3 Complete REST API Contract

| Group | Method & Path | Rate Limit / Auth | Input (`Body` / `Query` / `Params`) | Response |
| :--- | :--- | :--- | :--- | :--- |
| **Health** | `GET /health` | Global | — | `{ status, timestamp }` |
| **Auth** | `POST /signup` | `otpLimiter` | `{ email, password, name? }` | `201 { needsVerification: true, email }` |
| | `POST /verify-otp` | `authLimiter` | `{ email, code }` | `200 { user, token }` + Refresh Cookie |
| | `POST /resend-otp` | `otpLimiter` | `{ email }` | `200 { message }` |
| | `POST /signin` | `authLimiter` | `{ email, password }` | `200 { token, user }` or `403 { needsVerification }` |
| | `POST /auth/google` | `authLimiter` | `{ idToken }` | `200 { token, user }` + Refresh Cookie |
| | `POST /forgot-password` | `otpLimiter` | `{ email }` | `200 { message }` |
| | `POST /reset-password` | `authLimiter` | `{ email, code, newPassword }` | `200 { message }` + revokes all sessions |
| | `POST /refresh` | Global / Cookie | Cookie `flowboard_refresh_token` | `200 { token }` + rotates cookie |
| | `POST /logout` | Global / Cookie | Cookie `flowboard_refresh_token` | `200 { message }` + deletes DB hash |
| **Profile** | `GET /me` | `authMiddleware` | — | `200 { user }` (includes `hasPassword`) |
| | `PATCH /me` | `authMiddleware` | `{ name?, avatarUrl? }` | `200 { user }` |
| **Orgs** | `POST /organization` | `authMiddleware` | `{ name, description? }` | `201 { organization }` (creator=`OWNER`) |
| | `GET /organizations` | `authMiddleware` | — | `200 { organizations }` |
| | `DELETE /organization` | `OWNER` | `{ orgId }` | `200 { message }` |
| | `POST /invite` | `otpLimiter`, `OWNER/ADMIN` | `{ email, orgId, role }` | `201 { invitation }` + Invite Email |
| | `GET /invitations` | `OWNER/ADMIN` | `?orgId=` | `200 { invitations }` (`PENDING` & unexpired) |
| | `DELETE /invite/:inviteId` | `OWNER/ADMIN` | Param `inviteId` | `200 { message }` (`status = REVOKED`) |
| | `POST /accept` | `authMiddleware` | `{ token }` | `200 { membership }` |
| | `GET /organization/:orgId/members` | Org Member | Param `orgId` | `200 { members }` |
| | `PATCH /membership/role` | `OWNER` | `{ userId, orgId, role }` | `200 { membership }` |
| | `POST /organization/transfer-ownership` | `OWNER` | `{ orgId, newOwnerId }` | `200 { message }` |
| | `DELETE /membership` | Self / Privileged | `{ userId, orgId }` | `200 { message }` |
| **Boards** | `POST /board` | Org Member | `{ title, orgId }` | `201 { board }` (auto-creates 3 sections: 1000, 2000, 3000) |
| | `GET /boards` | Org Member | `?orgId=&search=&priority=&assigneeId=&labelId=` | `200 { boards }` (nested sections/issues/counts) |
| | `PUT /board` | Board Member | `{ boardId, title }` | `200 { board }` + WS `board:updated` |
| | `DELETE /board` | `OWNER/ADMIN` | `{ boardId }` | `200 { message }` |
| | `GET /board/:boardId/activity` | Board Member | Param `boardId` | `200 { activities }` (latest 50) |
| **Sections** | `POST /section` | Board Member | `{ title, boardId }` | `201 { section }` + WS `section:created` |
| | `GET /sections` | Board Member | `?boardId=` | `200 { sections }` |
| | `PUT /section` | Section Member | `{ sectionId, title }` | `200 { section }` + WS `section:updated` |
| | `PUT /section/reorder` | Section Member | `{ sectionId, prevSectionId?, nextSectionId?, position? }` | `200 { section }` + WS `section:reordered` |
| | `DELETE /section` | Section Member | `{ sectionId }` | `200 { message }` + WS `section:deleted` |
| **Issues** | `POST /issue` | Section Member | `{ title, description?, priority?, dueDate?, assigneeId?, labelIds?, boardId, sectionId }` | `201 { issue }` + Log + Notify + WS `issue:created` |
| | `GET /issues` | Board/Section Member | `?boardId=&sectionId=&search=&priority=&assigneeId=&labelId=` | `200 { issues }` |
| | `GET /issue/:issueId` | Issue Member | Param `issueId` | `200 { issue }` (includes comments + 30 activities) |
| | `PUT /issue` | Issue Member | `{ issueId, title?, description?, priority?, dueDate?, assigneeId?, labelIds? }` | `200 { issue }` + Log + Notify + WS `issue:updated` |
| | `PUT /issue/move` | Issue + Dest Member | `{ issueId, toSectionId, prevIssueId?, nextIssueId?, position? }` | `200 { issue }` + Log + WS `issue:moved` |
| | `DELETE /issue` / `/:issueId` | Issue Member | Param or Body `issueId` | `200 { message, issueId }` + WS `issue:deleted` |
| **Comments** | `GET /comments` | Issue Member | `?issueId=` | `200 { comments }` |
| | `POST /comment` | Issue Member | `{ issueId, content }` | `201 { comment }` + Log + Notify + WS `comment:created` |
| | `PUT /comment` | Author only | `{ commentId, content }` | `200 { comment }` + WS `comment:updated` |
| | `DELETE /comment` / `/:commentId` | Author / `OWNER` / `ADMIN` | Param or Body `commentId` | `200 { message, commentId }` + WS `comment:deleted` |
| **Labels** | `GET /labels` | Org Member | `?orgId=` | `200 { labels }` |
| | `POST /label` | Org Member | `{ orgId, name, color? }` | `201 { label }` |
| | `DELETE /label/:labelId` | `OWNER/ADMIN` | Param `labelId` | `200 { message, labelId }` |
| **Notifs** | `GET /notifications` | `authMiddleware` | — | `200 { notifications, unreadCount }` (latest 30) |
| | `PATCH /notifications/read` | `authMiddleware` | `{ notificationId? }` | `200 { message }` (marks 1 or all read) |

### 2.4 Key Algorithms & Domain Logic

1. **Fractional Indexing ([ordering.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/ordering.ts)):**
   - Uses `POSITION_GAP = 1000` (`Float`).
   - Empty list ➔ `1000`.
   - Prepend before first item (`nextPosition` only) ➔ `nextPosition / 2`.
   - Append after last item (`prevPosition` only) ➔ `prevPosition + 1000`.
   - Insert between two items ➔ `(prevPosition + nextPosition) / 2`.
   - **Time Complexity:** `O(1)` database write (updates **only 1 row** on every drag-and-drop).

2. **OTP Security ([otp.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/otp.ts)):**
   - Cryptographic 6-digit code (`crypto.randomInt(100000, 1000000)`), stored only as `SHA-256` hash (`codeHash`).
   - `OTP_TTL_MS = 10 minutes`, `MAX_OTP_ATTEMPTS = 5` (deletes record on expiry, lockout, or successful verification).

3. **Token Rotation ([tokens.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/tokens.ts)):**
   - Access JWT: `15m` (`JWT_SECRET`).
   - Refresh JWT: `7d` (`REFRESH_SECRET`) with unique `jti: crypto.randomUUID()` so concurrent tokens never hash-collide; stored as `SHA-256` in `RefreshToken`.

---

## 3. WebSocket Server Low-Level Design (`apps/websockets`)

### 3.1 Single-Port HTTP + WS Server ([index.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/index.ts))
- Node's `createServer` handles HTTP (`GET /health`, `POST /internal/broadcast`), while `WebSocketServer({ noServer: true })` handles `upgrade` events on the **same port (`3002`)**.
- **Pre-Upgrade Authentication:** `authenticateWsConnection(req)` verifies `?token=<JWT>` and queries `prisma.user.findUnique` for `{ id, email, name, avatarUrl }` *before* `wss.handleUpgrade(...)` completes—preventing early-frame race conditions.
- **Heartbeat:** Every `30,000 ms`, server pings all clients and terminates any socket that missed the previous `pong`.

### 3.2 `RoomManager` Data Structures ([roomManager.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/roomManager.ts))

```ts
// Board-scoped presence & board event fan-out
private rooms = new Map<string, Set<AuthenticatedSocket>>();

// User-scoped delivery across all open tabs (global live notifications)
private userSockets = new Map<string, Set<AuthenticatedSocket>>();
```

- **Multi-Tab Presence Deduplication:**
  - `joinRoom` checks if `socket.userId` already has another socket in `rooms.get(boardId)`. Only broadcasts `user_joined` if `isFirstConnectionForUser === true`.
  - `leaveRoom` only broadcasts `user_left` when `wentOffline === true` (user's last tab left that board).
  - `getOnlineUsers` deduplicates via `Map<userId, PresenceUser>`.

### 3.3 Internal Broadcast Endpoint ([internalHandler.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/internalHandler.ts))
- Protected by `x-internal-secret` checked via `crypto.timingSafeEqual` and capped at `MAX_BODY_BYTES = 1 MB`.
- Supports two discriminated payload shapes:
  1. `{ kind: "board_event", boardId, actorUserId, type, data }` ➔ `roomManager.broadcast(boardId, ...)` (sent to all sockets in the room so actor's other tabs also stay synced).
  2. `{ kind: "user_notification", userId, notification }` ➔ `roomManager.sendToUser(userId, { type: "notification:new", notification })`.

### 3.4 WebSocket Wire Protocol ([types.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/types.ts))

| Direction | Event `type` | Payload |
| :--- | :--- | :--- |
| **Client ➔ Server** | `join_board` / `leave_board` | `{ boardId }` |
| **Client ➔ Server** | `issue:dragging` | `{ boardId, issueId, isDragging }` *(ephemeral, excludes sender)* |
| **Client ➔ Server** | `comment:typing` | `{ boardId, issueId, isTyping }` *(ephemeral, excludes sender)* |
| **Server ➔ Client** | `room_state` | `{ boardId, users: PresenceUser[] }` |
| **Server ➔ Client** | `user_joined` / `user_left` | `{ boardId, user: PresenceUser }` / `{ boardId, userId }` |
| **Server ➔ Client** | `board:updated`, `section:*`, `issue:*`, `comment:*` | `{ boardId, userId, data }` *(pushed from backend only)* |
| **Server ➔ Client** | `notification:new` | `{ notification }` |

---

## 4. Frontend Low-Level Design (`apps/frontend`)

### 4.1 Component & Context Tree

```text
BrowserRouter (main.tsx)
└── AuthProvider (session, OTP, Google, profile)
    └── RealtimeProvider (single WS socket + live notifications)
        ├── /signin, /signup, /forgot-password  -> AuthPage
        ├── /invite?token=...                   -> InvitePage (redirect-aware)
        ├── /orgs                               -> OrganizationPage (Navbar + Team/Invites)
        ├── /orgs/:orgId/boards                 -> BoardsPage (Navbar + Labels Manager)
        └── /orgs/:orgId/boards/:boardId        -> BoardPage
                                                   ├── Navbar (NotificationBell + ProfileModal)
                                                   ├── IssueModal (Assignee, Labels, Comments, Typing)
                                                   └── ActivityDrawer (Board timeline)
```

### 4.2 Single-Flight 401 Refresh Lock ([api.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/frontend/src/lib/api.ts))
- Concurrent `401` responses share a single in-flight `refreshPromise` calling `POST /refresh` (`credentials: "include"`).
- On success, `apiFetch` updates `localStorage`, dispatches `"flowboard:token-refreshed"` (so `AuthContext` updates `token` and `RealtimeContext` reconnects WS with the new JWT), and retries the failed request once (`retryOn401 = false`).
- On failure, `clearStoredSession()` clears storage and dispatches `"flowboard:auth-expired"`.

### 4.3 Drag-and-Drop Fractional Placement ([BoardPage.tsx](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/frontend/src/pages/BoardPage.tsx))
- On card `dragStart`, client sends `emitDragging(boardId, issue.id, true)` so peers see a live `"<Name> is moving..."` badge.
- On drop onto `(toSection, targetIndex?)`: filters out the dragged card from `toSection.issues`, reads `siblings[insertAt - 1]?.id` (`prevIssueId`) and `siblings[insertAt]?.id` (`nextIssueId`), and sends `PUT /issue/move`.
- On column header drop, computes `prevSectionId` and `nextSectionId` similarly and calls `PUT /section/reorder`.
