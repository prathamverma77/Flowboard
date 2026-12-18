# FlowBoard — File-by-File Redis Execution Walkthrough

This guide traces the Redis code **exactly like an Express request**:  
**Where it starts → which function it calls → what happens inside → what it returns if Redis works vs. what fallback runs if Redis fails or is off.**

---

## Before Starting: Why FlowBoard Creates 4 Redis Connections

If you look at [apps/backend/src/lib/redis.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/redis.ts) and [apps/websockets/src/lib/redis.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/lib/redis.ts), you'll notice there isn't just one `new Redis(...)`. There are **4** clients, each for a specific reason:

1. **Backend `client`** ([apps/backend/src/lib/redis.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/redis.ts#L12-L38))
   - Used for **caching** (`GET`/`SET`/`DEL`) and **publishing** real-time events (`PUBLISH flowboard:ws`).
   - Configured with `enableOfflineQueue: false`, `maxRetriesPerRequest: 1` so if Redis crashes, HTTP routes fail **instantly** and fall back to Postgres instead of hanging.
2. **Backend `rateLimitClient`** ([apps/backend/src/lib/redis.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/redis.ts#L45-L65))
   - Used *only* by `express-rate-limit` (`RedisStore`).
   - Configured with `enableOfflineQueue: true`, `maxRetriesPerRequest: 2` because at server startup `rate-limit-redis` immediately loads a Lua script (`SCRIPT LOAD`) before the TCP handshake finishes.
3. **WebSockets `pubClient`** ([apps/websockets/src/lib/redis.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/lib/redis.ts#L63-L66))
   - Publishes ephemeral WS events (`comment:typing`, `issue:dragging`, `user_joined`, `user_left`) with `enableOfflineQueue: false`.
4. **WebSockets `subClient`** ([apps/websockets/src/lib/redis.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/lib/redis.ts#L68-L71))
   - Subscribes to `flowboard:ws`. Redis locks any connection running `SUBSCRIBE` into **subscriber-only mode** (it cannot run normal `GET`/`PUBLISH` commands anymore), which is why `subClient` MUST be a separate `pubClient.duplicate(...)` connection.

---

## Flow 1 (Easiest): Rate Limiting (`apiLimiter`, `authLimiter`, `otpLimiter`)

Let's trace an incoming HTTP request like `GET /boards?orgId=123` or `POST /signin`.

### Step 1: Server Boot Registers Middleware
In [apps/backend/index.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/index.ts#L31):
```ts
app.use(apiLimiter);
```
Every request hits `apiLimiter` **before** reaching any route handler (`/boards`, `/issue`, etc.). Auth/email routes also run tighter route-level limiters (`authLimiter` or `otpLimiter` in [apps/backend/src/routes/auth.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/auth.ts) and [apps/backend/src/routes/organization.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/organization.ts)).

### Step 2: Rate Limiter Chooses Redis vs. In-Memory Store
When [apps/backend/src/middleware/rateLimiter.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/middleware/rateLimiter.ts#L5-L16) is imported:
1. It calls `buildStore("rl:api:")` (or `"rl:auth:"`, `"rl:otp:"`).
2. `buildStore` calls `getRateLimitRedisClient()` in [apps/backend/src/lib/redis.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/redis.ts#L45).
3. Inside `getRateLimitRedisClient()`:
   - **If `REDIS_URL` is empty:** returns `null`. Back in `buildStore()`, `if (!redis) return undefined;` → `express-rate-limit` falls back to its built-in **in-memory** store.
   - **If `REDIS_URL` is set:** creates the `rateLimitClient` singleton (once) and returns it → `buildStore()` wraps it in `new RedisStore({ prefix, sendCommand: (command, ...args) => redis.call(command, ...args) })`.

### Step 3: On Each Request Inside `apiLimiter`
1. `RedisStore` hashes/combines the client's IP (`req.ip`, enabled cleanly via `app.set("trust proxy", 1)` in `index.ts`) with the prefix, e.g. `rl:api:127.0.0.1`.
2. It runs a Redis Lua script via `redis.call(...)` to atomically increment the counter and set its expiry (`windowMs = 60_000` for `apiLimiter`, `15 * 60_000` for `authLimiter`/`otpLimiter`).
3. **Branching outcome:**
   - **Redis works & count ≤ limit (e.g. ≤ 120):** calls `next()` → request continues into your Express route.
   - **Redis works & count > limit:** blocks the request immediately with HTTP **`429`** (`{ error: "Too many requests, please slow down" }`). Your route & Postgres never even run.
   - **Redis crashes or times out:** because `passOnStoreError: true` is set on every limiter in [rateLimiter.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/middleware/rateLimiter.ts#L24), `express-rate-limit` catches the Redis error and still calls `next()` (**fail-open**) so a Redis outage never takes down your whole API.

---

## Flow 2: Cache-Aside on `GET /boards` & Cache Invalidation

Let's trace `GET /boards?orgId=org_1` end-to-end when the user opens a workspace.

### Step 1: Route & Auth Middleware
In [apps/backend/index.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/index.ts#L40) → `app.use("/", boardRoutes)` → [apps/backend/src/routes/board.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/board.ts#L67):
1. `router.use(authMiddleware)` verifies the JWT (`Authorization: Bearer ...`) and attaches `req.userId`.
2. Inside `GET /boards`:
   - Extracts `userId = getAuthUserId(req)` and parses `{ orgId, search, priority, assigneeId, labelId }` from `req.query`.
   - Calls `await requireOrgRole(userId, orgId)` (this also uses Redis! We trace it in **Flow 3** below). Once it returns without throwing `403`, we know the user is in `org_1`.

### Step 2: Check If Request Is Cacheable
Back in [apps/backend/src/routes/board.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/board.ts#L74-L82):
```ts
const isUnfiltered = !search && !priority && !assigneeId && !labelId;
const cacheKey = orgBoardsCacheKey(orgId); // returns "boards:org:org_1"
```
- **Why only unfiltered?** Filtered searches (`?search=bug&priority=HIGH`) have infinite combinations and shouldn't pollute Redis. If any filter is present, `isUnfiltered` is `false` → skips Redis completely and goes straight to Postgres.
- **If `isUnfiltered` is `true`:** calls `await cacheGetJson<unknown[]>(cacheKey)` in [apps/backend/src/lib/cache.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/cache.ts#L14-L24).

### Step 3: Inside `cacheGetJson(key)` ([apps/backend/src/lib/cache.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/cache.ts#L14-L24))
1. Calls `getRedisClient()` and `isRedisReady()` from [apps/backend/src/lib/redis.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/redis.ts#L12-L42).
2. `isRedisReady()` simply checks `client?.status === "ready"`.
3. **If Redis is unconfigured OR still connecting / disconnected:**
   - Immediately hits `if (!redis || !isRedisReady()) return null;` (doesn't wait!).
4. **If Redis IS ready:**
   - Runs `const raw = await redis.get("boards:org:org_1")`.
   - **If key exists in Redis:** parses `JSON.parse(raw)` and returns the cached `boards` array.
   - **If key doesn't exist (`raw === null`) OR `redis.get` throws:** returns `null` (the `catch` block swallows errors so cache failures never crash requests).

### Step 4: Back in `GET /boards` ([apps/backend/src/routes/board.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/board.ts#L78-L127))
- **Case A — Cache HIT (`cachedBoards !== null`):**
  1. Sets response header `res.setHeader("X-Cache", "HIT")`.
  2. Immediately sends `res.status(200).json({ boards: cachedBoards })`.
  3. **Postgres (`prisma.board.findMany`) is completely skipped.**
- **Case B — Cache MISS (`cachedBoards === null`) or Redis down:**
  1. Runs the big `await prisma.board.findMany({ ... })` query against Neon PostgreSQL (fetching boards, sections, issues, assignees, labels, comment counts).
  2. If `isUnfiltered`, fires `void cacheSetJson(cacheKey, boards, 120)` in the background (note `void` = don't block the HTTP response waiting for Redis write!).
     - Inside `cacheSetJson` ([cache.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/cache.ts#L26-L40)): if Redis is ready, runs `await redis.set("boards:org:org_1", JSON.stringify(boards), "EX", 120)` (`"EX"` = auto-expire after **120 seconds**). If Redis is offline or throws, silently returns.
  3. Sets `res.setHeader("X-Cache", "MISS")` and returns `res.status(200).json({ boards })`.

### Step 5: Cache Invalidation (Deleting Stale Boards Cache on Mutations)
Whenever *anything* visible inside `GET /boards` changes, the route runs:
```ts
void invalidateOrgBoardsCache(orgId);
```
Inside `invalidateOrgBoardsCache` ([cache.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/cache.ts#L42-L51)):
- Checks `if (!redis || !isRedisReady()) return;`.
- Runs `await redis.del("boards:org:" + orgId)`.
- Next `GET /boards` sees `null` (MISS), fetches fresh data from Postgres, and repopulates Redis.

**Where `invalidateOrgBoardsCache` is called:**
- Board create / rename / delete ([board.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/board.ts))
- Section create / rename / reorder / delete ([section.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/section.ts))
- Issue create / update / move / delete ([issue.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/issue.ts))
- Comment create / update / delete ([comments.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/comments.ts))
- Label create ([labels.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/labels.ts))
- User updates profile name/avatar (`PATCH /me` in [profile.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/profile.ts) loops over all orgs the user belongs to)
- Org deleted (`DELETE /organization` in [organization.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/organization.ts))

---

## Flow 3: RBAC Membership Cache (`membership:<userId>:<orgId>`)

Every protected route calls `requireOrgRole(userId, orgId, allowedRoles)` (either directly or through `requireBoardAccess` / `requireSectionAccess` / `requireIssueAccess` / `requireCommentAccess`).

### Step 1: Controller Calls `requireOrgRole`
Example: `POST /board` calls `await requireOrgRole(userId, orgId)` in [apps/backend/src/middleware/authorize.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/middleware/authorize.ts#L13-L53).

### Step 2: Check Redis First
Inside `requireOrgRole`:
1. Computes key via `membershipCacheKey(userId, orgId)` → `"membership:user_1:org_1"`.
2. Calls `await cacheGetJson(cacheKey)` ([cache.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/cache.ts#L14-L24)).
3. **If Redis has `{ id, userId, orgId, role }`:** skips Postgres completely and goes straight to Step 4!
4. **If Redis returns `null` (miss or Redis down):**
   - Queries Neon Postgres: `await prisma.membership.findUnique({ where: { userId_orgId: { userId, orgId } }, select: { id: true, userId: true, orgId: true, role: true } })`.
   - **Important:** Only if `membership` is found (`if (membership)`), caches it via `void cacheSetJson(cacheKey, membership, 300)` (**5 minutes** TTL). Non-members are not cached so newly invited users work immediately.

### Step 3: Role Validation & Return
- If `!membership` → throws `AppError(403, "You are not a member of this organization")`.
- If `!allowedRoles.includes(membership.role)` → throws `AppError(403, "Insufficient permissions for this action")`.
- Otherwise returns `membership` back to the route controller.

### Step 4: Membership Cache Invalidation
Because a user's cached role would otherwise stay valid for up to 5 minutes, [apps/backend/src/routes/organization.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/organization.ts) calls `void invalidateMembershipCache(targetUserId, orgId)` (`redis.del("membership:user_1:org_1")`) whenever:
- A member's role changes (`PUT /membership/role`)
- Ownership transfers (`POST /organization/transfer-ownership` invalidates both old & new owner)
- A member leaves or is kicked (`DELETE /membership`)
- An org is deleted (`DELETE /organization` loops over every ex-member and deletes their key)

---

## Flow 4: Real-Time Pub/Sub (`flowboard:ws`) — Backend ↔ Redis ↔ WebSockets

FlowBoard runs **two separate servers**:
- **Backend** (port `3001`) handles REST mutations (`PUT /issue/move`, `DELETE /membership`).
- **WebSockets** (port `3002`) holds live browser WebSocket connections.

Redis Pub/Sub is the **radio channel** (`"flowboard:ws"`) connecting them.

---

### Part A: Backend Pushes an Event to Redis (or HTTP Fallback)

Suppose Alice drags an issue card to another column:

1. **Frontend → Backend:** calls `PUT /issue/move` in [apps/backend/src/routes/issue.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/issue.ts#L327).
2. Route updates Postgres (`prisma.issue.update`), deletes stale board cache (`void invalidateOrgBoardsCache(orgId)`), and calls:
   ```ts
   void emitBoardEvent({
     boardId: existingIssue.boardId,
     actorUserId: userId,
     type: "issue:moved",
     data: { issue: movedIssue, fromSectionId, toSectionId },
   });
   ```
3. Inside `emitBoardEvent` ([apps/backend/src/lib/realtime.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/realtime.ts#L77-L90)), it wraps the event with `kind: "board_event"` and passes it to `publishRealtimePayload(payload)` ([realtime.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/lib/realtime.ts#L44-L75)):
   - Calls `getRedisClient()` and `isRedisReady()`.
   - **Branch 1 (Redis is UP):**
     - Runs `await redis.publish("flowboard:ws", JSON.stringify(payload))`.
     - **Returns immediately!** The WebSockets server picks it up from Redis in Part B.
   - **Branch 2 (`REDIS_URL` unset, Redis offline, OR `redis.publish` throws):**
     - Falls back to an internal HTTP `fetch("${env.WS_INTERNAL_URL}/internal/broadcast", { headers: { "x-internal-secret": env.INTERNAL_WS_SECRET }, body: ... })`.
     - In [apps/websockets/src/internalHandler.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/internalHandler.ts#L74-L176), the WebSockets server verifies `x-internal-secret` and calls `roomManager.broadcast(...)` / `sendToUser(...)` / `evictUserFromBoards(...)` directly!
   - **If even the WS server is offline:** logs error and returns cleanly so the REST `PUT /issue/move` response still succeeds `200 OK`.

*(Same exact path happens for `emitUserNotification` → `kind: "user_notification"` and `emitForceLeaveOrg` → `kind: "force_leave_org"`!)*

---

### Part B: WebSockets Server Listens to Redis & Pushes to Browsers

1. **At WebSockets server startup** in [apps/websockets/index.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/index.ts#L121-L152):
   It calls `initWsPubSub((payload) => { ... })` defined in [apps/websockets/src/lib/redis.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/lib/redis.ts#L55-L93).
2. Inside `initWsPubSub`:
   - **If `env.REDIS_URL` is empty:** logs `"running in single-instance local mode"` and returns (relies solely on `/internal/broadcast` HTTP fallback).
   - **If `env.REDIS_URL` is set:**
     1. Creates `pubClient` and `subClient = pubClient.duplicate(...)`.
     2. Attaches `subClient.on("ready", () => subClient.subscribe("flowboard:ws"))` — subscribes cleanly once connected and **re-subscribes automatically** if Redis ever restarts.
     3. Attaches `subClient.on("message", (channel, raw) => ...)` **once** at startup: parses JSON into `WsPubSubPayload` and invokes the callback in `apps/websockets/index.ts`.
3. **Back in `apps/websockets/index.ts` callback** ([lines 121–152](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/index.ts#L121-L152)):
   Switches on `payload.kind`:
   - `"board_event"` → `roomManager.broadcast(payload.boardId, { type: payload.type, ... })` sends to all sockets in that board room.
   - `"user_notification"` → `roomManager.sendToUser(payload.userId, { type: "notification:new", ... })` sends to all tabs owned by that user.
   - `"ephemeral_board_event"` → `roomManager.broadcast(payload.boardId, payload.message, payload.excludeConnectionId)` relays typing/dragging/presence without echoing back to the sender's own socket.
   - `"force_leave_org"` → `roomManager.evictUserFromBoards(payload.userId, payload.boardIds)` kicks removed members out of active rooms immediately.

---

### Part C: Browser-to-Browser Ephemeral Events (Typing / Dragging / Presence)

What if Bob starts typing a comment or dragging a card in the browser? That goes **Browser → WebSockets directly** (no Backend REST call):

1. Browser sends `{ type: "comment:typing", boardId, issueId, isTyping: true }` over WebSocket.
2. [apps/websockets/src/boardEvents.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/boardEvents.ts#L43-L194) handles the frame and calls `relayEphemeral(boardId, socket, message)` ([lines 11–26](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/boardEvents.ts#L11-L26)):
   - Calls `isWsRedisEnabled()` (`Boolean(env.REDIS_URL)`).
   - **If enabled:** calls `publishWsPubSub({ kind: "ephemeral_board_event", boardId, excludeConnectionId: socket.connectionId, message })` in [apps/websockets/src/lib/redis.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/websockets/src/lib/redis.ts#L41-L53):
     - If `pubClient.status === "ready"`, publishes to `"flowboard:ws"` and returns `true` → `relayEphemeral` returns (Part B delivers it to all WS instances!).
     - If `pubClient` isn't ready or fails, returns `false`.
   - **Fallback (`!isWsRedisEnabled()` or `!published`):** immediately calls `roomManager.broadcast(boardId, message, socket)` locally in-memory!

---

## Quick Reference: Every Redis Key & Channel in FlowBoard

| Key / Channel | Who Writes | TTL / Mode | Who Reads | What Happens If Redis Fails |
|---|---|---|---|---|
| `rl:api:<ip>` | Backend `apiLimiter` | 60 sec | Backend `apiLimiter` | `passOnStoreError: true` → request still allowed |
| `rl:auth:<ip>` | Backend `authLimiter` | 15 min | Backend `authLimiter` | `passOnStoreError: true` → request still allowed |
| `rl:otp:<ip>` | Backend `otpLimiter` | 15 min | Backend `otpLimiter` | `passOnStoreError: true` → request still allowed |
| `boards:org:<orgId>` | `GET /boards` (`cacheSetJson`) | 120 sec | `GET /boards` (`cacheGetJson`) | Returns `null` → queries Postgres (`X-Cache: MISS`) |
| `membership:<userId>:<orgId>` | `requireOrgRole` (`cacheSetJson`) | 300 sec | `requireOrgRole` (`cacheGetJson`) | Returns `null` → queries Postgres |
| `flowboard:ws` | Backend `realtime.ts` & WS `pubClient` | Pub/Sub (no TTL) | WS `subClient` | Backend falls back to HTTP `/internal/broadcast`; WS falls back to `roomManager.broadcast` |
