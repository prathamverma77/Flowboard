# FlowBoard — Redis Implementation Guide (Beginner to Production)

> **Who this is for:** You've never used Redis before and want to understand **why** Redis is used in real systems—using actual FlowBoard bottlenecks, concrete data examples, and step-by-step code instead of generic textbook definitions.  
> **Prerequisites:** Your Docker stack ([docker_implementation.md](./docker_implementation.md)) is running with `redis:7.4.0-alpine` on the internal Docker network (`redis://redis:6379`).

---

## Table of Contents
1. [Redis From Zero — Using Real FlowBoard Examples](#1-redis-from-zero--using-real-flowboard-examples)
2. [Architecture: Before vs After Redis](#2-architecture-before-vs-after-redis)
3. [File Map (What We Create & Edit)](#3-file-map-what-we-create--edit)
4. [Setup — Install Packages](#4-setup--install-packages)
5. [Stage 1 — Shared Redis Client & Distributed Rate Limiting](#5-stage-1--shared-redis-client--distributed-rate-limiting)
6. [Stage 2 — Read Caching & Cache Invalidation (`GET /boards` & RBAC)](#6-stage-2--read-caching--cache-invalidation-get-boards--rbac)
7. [Stage 3 — Redis Pub/Sub for Horizontally Scalable WebSockets](#7-stage-3--redis-pubsub-for-horizontally-scalable-websockets)
8. [Verification & Live Experiments (`redis-cli`)](#8-verification--live-experiments-redis-cli)
9. [Common Mistakes & Interview Takeaways](#9-common-mistakes--interview-takeaways)

---

## 1. Redis From Zero — Using Real FlowBoard Examples

Right now, FlowBoard stores **everything** in PostgreSQL (Neon) and keeps rate-limit counters + WebSocket rooms in **Node/Bun process RAM**.

Here are the **3 concrete problems** that happen as soon as your app restarts or scales beyond 1 container—and how Redis solves each one:

### Problem 1: Rate Limits Wipe on Restart (and Break With 2 Backend Servers)
Look at [apps/backend/src/middleware/rateLimiter.ts](../apps/backend/src/middleware/rateLimiter.ts): `otpLimiter` allows 5 requests per 15 minutes. By default, `express-rate-limit` stores counters in your backend container's local RAM.
- If `backend` restarts, all attacker counters reset to `0`.
- If you run 2 `backend` servers behind a load balancer, an attacker gets `5 + 5 = 10` OTP requests!

**How Redis solves it (Atomic Counters + TTL):**  
Redis acts like a **shared RAM dictionary (`Map`) outside your app servers**. Every backend server increments the **same** key in Redis:
```text
Key:   "rl:otp:192.168.1.10"
Value: "3"
TTL:   842 seconds left (auto-deletes after 15 minutes!)
```
Because Redis runs commands **atomically** (single-threaded command execution) and automatically expires keys using **TTL (Time To Live)**, counters survive backend restarts and work identically across 1 or 10 backend replicas.

---

### Problem 2: Every Board Open Hits Neon Postgres 5 Tables Deep
Every time a teammate opens a board—or refreshes after a WebSocket `issue:moved` push—[GET /boards](../apps/backend/src/routes/board.ts) queries Neon over the internet (`~40–100 ms`), joining `Board -> Section -> Issue -> Assignee + Labels + _count.comments`. And *every* protected endpoint also queries `Membership` inside `requireOrgRole`.

**How Redis solves it (Cache-Aside Pattern):**  
RAM access inside Docker (`redis://redis:6379`) takes **< 1 ms**. Instead of asking Neon for the exact same unchanged board 50 times in a minute:
1. Check Redis first (`GET "boards:org:cm123"`).
2. **Cache HIT:** Return parsed JSON immediately (~1 ms, zero Postgres queries!).
3. **Cache MISS:** Query Neon once, store the JSON string in Redis with a **TTL** (`SETEX "boards:org:cm123" 120 "[...]"`), and return it.
4. **Cache INVALIDATION:** The moment someone creates, edits, moves, or deletes a board, column, issue, comment, or label in that org, run `DEL "boards:org:cm123"` so nobody reads stale data!

---

### Problem 3: Two WebSocket Servers Can't Talk to Each Other
Look at [apps/websockets/src/roomManager.ts](../apps/websockets/src/roomManager.ts) and [apps/backend/src/lib/realtime.ts](../apps/backend/src/lib/realtime.ts):
- `rooms` lives inside **one** WS server's RAM.
- `backend` sends an HTTP `POST` to **one** `http://websockets:3002/internal/broadcast`.

If you scale to **2 WebSocket servers** (`WS-1` and `WS-2`):
- User A connects to `WS-1`.
- User B connects to `WS-2`.
- When User A moves a card, `backend` pushes to `WS-1`—**User B on `WS-2` never receives the update!** Even worse, `issue:dragging` from User A stays stuck inside `WS-1`!

**How Redis solves it (Pub/Sub Radio Channel):**  
Think of Redis Pub/Sub like a **live radio broadcast** (not a stored database key):
- Both `WS-1` and `WS-2` tune into (`SUBSCRIBE`) channel `"flowboard:ws"`.
- `backend` (for DB mutations & notifications) and `WS-1` (for ephemeral dragging/typing) **broadcast** (`PUBLISH "flowboard:ws" payload`).
- Redis delivers the message instantaneously to **both** `WS-1` and `WS-2`, and each server forwards it to whichever connected user sockets it holds!

> **Crucial Rule — When NOT to Use Redis:**  
> Never replace PostgreSQL with Redis as your primary database. Redis is RAM-first and has no SQL joins or foreign-key constraints. **Postgres = permanent source of truth; Redis = fast cache, shared counters, and real-time message bus.**

---

## 2. Architecture: Before vs After Redis

```mermaid
flowchart LR
    API["apps/backend (:3001)"]
    WS1["apps/websockets Replica 1 (:3002)"]
    WS2["apps/websockets Replica 2 (:3003)"]
    Redis[("Redis 7.4 (:6379 Internal)\n- Rate Limits (rl:*)\n- Cache (boards:*, membership:*)\n- Pub/Sub (flowboard:ws)")]
    Neon[("Neon PostgreSQL")]

    API -->|"INCR/EXPIRE, GET/SET/DEL"| Redis
    API -->|"PUBLISH flowboard:ws"| Redis
    API -->|"Cache Miss & Writes"| Neon
    Redis -->|"SUBSCRIBE flowboard:ws"| WS1
    Redis -->|"SUBSCRIBE flowboard:ws"| WS2
    WS1 <-->|"Ephemeral Events"| Redis
    WS2 <-->|"Ephemeral Events"| Redis
```

---

## 3. File Map (What We Create & Edit)

```text
apps/backend/
├── package.json                        [EDIT] Add ioredis + rate-limit-redis
└── src/
    ├── config/env.ts                   [EDIT] Add REDIS_URL
    ├── lib/
    │   ├── redis.ts                    [CREATE] Shared ioredis client + fail-open helpers
    │   ├── cache.ts                    [CREATE] Key builders + invalidation helpers
    │   └── realtime.ts                 [EDIT] Publish to Redis Pub/Sub (HTTP fallback if no Redis)
    ├── middleware/
    │   ├── rateLimiter.ts              [EDIT] RedisStore per limiter (unique prefix, Memory fallback)
    │   └── authorize.ts                [EDIT] Cache-aside on requireOrgRole membership lookups
    └── routes/
        ├── board.ts                    [EDIT] Cache unfiltered GET /boards + invalidate on mutations
        ├── section.ts                  [EDIT] Invalidate org boards cache on section mutations
        ├── issue.ts                    [EDIT] Invalidate org boards cache on issue mutations
        ├── comments.ts                 [EDIT] Invalidate org boards cache on comment count changes
        ├── labels.ts                   [EDIT] Invalidate org boards cache on label changes
        └── organization.ts             [EDIT] Invalidate membership + org boards caches

apps/websockets/
├── package.json                        [EDIT] Add ioredis
├── index.ts                            [EDIT] Assign connectionId + subscribe to Redis Pub/Sub
└── src/
    ├── config/env.ts                   [EDIT] Add REDIS_URL
    ├── types.ts                        [EDIT] Add connectionId on AuthenticatedSocket
    ├── lib/redis.ts                    [CREATE] Separate pub & sub ioredis clients (.duplicate())
    └── boardEvents.ts                  [EDIT] Publish ephemeral events via Redis when enabled

docker-compose.yml                      [EDIT] Pass REDIS_URL + depends_on redis to websockets
```

---

## 4. Setup — Install Packages

Run from repo root (`FlowBoard/`):

```powershell
# Backend needs ioredis (Redis client) + rate-limit-redis (Express limiter store)
cd apps/backend
bun add ioredis rate-limit-redis

# WebSockets needs ioredis for Pub/Sub
cd ../websockets
bun add ioredis
```

> **Why `ioredis` instead of `node-redis`?**  
> `ioredis` has clean built-in TypeScript types, automatic exponential-backoff reconnects out of the box, native `.duplicate()` for Pub/Sub connections, and works identically on Bun and Node.

---

## 5. Stage 1 — Shared Redis Client & Distributed Rate Limiting

### Step 1A: Add `REDIS_URL` to `apps/backend/src/config/env.ts`

**Why:** Allows Docker (`redis://redis:6379`) to enable Redis while leaving `REDIS_URL` optional in local non-Docker dev (where `apps/backend` gracefully falls back to in-memory rate limiting and direct Postgres queries).

Add inside `export const env = { ... }` in `apps/backend/src/config/env.ts`:
```ts
  REDIS_URL: process.env.REDIS_URL || "",
```

---

### Step 1B: CREATE `apps/backend/src/lib/redis.ts`

**Why:**
1. Creates a **single shared `ioredis` connection** (never open a new TCP connection per HTTP request!).
2. Configures **fail-open safety**: if Redis restarts or is unreachable temporarily, FlowBoard logs the error and continues using PostgreSQL instead of crashing requests.

```ts
import Redis from "ioredis";
import { env } from "../config/env";

let client: Redis | null = null;

/**
 * Returns the shared Redis client if REDIS_URL is configured, or null otherwise.
 * Callers should gracefully fall back to DB/memory when null or offline.
 */
export function getRedisClient(): Redis | null {
  if (!env.REDIS_URL) {
    return null;
  }

  if (!client) {
    client = new Redis(env.REDIS_URL, {
      // Avoid hanging HTTP requests if Redis is temporarily down
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: false,
      retryStrategy(times) {
        return Math.min(times * 200, 3000);
      },
    });

    client.on("connect", () => {
      console.log("Backend connected to Redis");
    });

    client.on("error", (err) => {
      console.error("Backend Redis error:", err.message);
    });
  }

  return client;
}

export function isRedisReady(): boolean {
  return client?.status === "ready";
}
```

> **Why `enableOfflineQueue: false` and `maxRetriesPerRequest: 1`?**  
> By default, `ioredis` queues commands in memory while disconnected—so if Redis goes down for 10 seconds, every `GET /boards` hangs waiting for Redis! Setting `enableOfflineQueue: false` makes Redis fail fast in `< 1 ms` so our cache helper immediately falls back to Neon PostgreSQL.

---

### Step 1C: EDIT `apps/backend/src/middleware/rateLimiter.ts`

**Why:** Replaces in-memory counters with Redis-backed `RedisStore` when `REDIS_URL` is configured.

**Two crucial Redis details here:**
1. **Unique `prefix` per limiter (`rl:api:`, `rl:auth:`, `rl:otp:`):** `express-rate-limit` v8 **forbids** sharing one store/prefix across multiple limiters—otherwise hitting `/boards` would consume your `/signin` or `/signup` OTP quota!
2. **`passOnStoreError: true`:** If Redis blips offline, users aren't blocked with `500` errors.

```ts
import rateLimit from "express-rate-limit";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import { getRedisClient } from "../lib/redis";

function buildStore(prefix: string) {
  const redis = getRedisClient();
  if (!redis) {
    // Fallback to default MemoryStore when REDIS_URL is not configured (e.g. non-Docker local dev)
    return undefined;
  }

  return new RedisStore({
    prefix,
    sendCommand: (command: string, ...args: string[]) =>
      redis.call(command, ...args) as Promise<RedisReply>,
  });
}

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  limit: 20, // max 20 auth req per IP per 15m window
  standardHeaders: "draft-8",
  legacyHeaders: false,
  passOnStoreError: true,
  store: buildStore("rl:auth:"),
  message: { error: "Too many auth attempts, please try again later" },
});

// Tighter limit for endpoints that trigger outbound emails
export const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: false,
  passOnStoreError: true,
  store: buildStore("rl:otp:"),
  message: { error: "Too many OTP requests, please wait 15 minutes" },
});

export const apiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 min
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  passOnStoreError: true,
  store: buildStore("rl:api:"),
  message: { error: "Too many requests, please slow down" },
});
```

---

## 6. Stage 2 — Read Caching & Cache Invalidation (`GET /boards` & RBAC)

### The Golden Rule of Caching
> **"There are only two hard things in Computer Science: cache invalidation and naming things."**

Whenever you cache data in Redis (`SET key value EX 120`), you **must** delete (`DEL`) that key whenever the underlying Postgres row changes—otherwise users see deleted cards or old roles until the TTL expires!

### Concrete FlowBoard Key Design

| What We Cache | Key Pattern | TTL | Invalidated When |
| :--- | :--- | :--- | :--- |
| **Unfiltered org boards** (`GET /boards?orgId=...`) | `boards:org:<orgId>` | `120s` | Board, section, issue, comment, or label created/updated/moved/deleted |
| **Org membership check** (`requireOrgRole`) | `membership:<userId>:<orgId>` | `300s` | Role updated, member removed, ownership transferred, invite accepted, org deleted |

> **Why skip caching when `?search=`, `?priority=`, `?assigneeId=`, or `?labelId=` is present?**  
> Filtered queries have huge key combinations with very low cache-hit rates. Caching only the unfiltered default `GET /boards?orgId=...` gives you 90%+ of the speedup with 1 predictable key per org (`boards:org:<orgId>`) to invalidate!

---

### Step 2A: CREATE `apps/backend/src/lib/cache.ts`

**Why:** Centralizes JSON cache get/set and domain invalidation helpers so routes never hardcode raw Redis key strings in multiple places.

```ts
import { getRedisClient, isRedisReady } from "./redis";

const BOARDS_CACHE_TTL_SEC = 120;
const MEMBERSHIP_CACHE_TTL_SEC = 300;

export function orgBoardsCacheKey(orgId: string): string {
  return `boards:org:${orgId}`;
}

export function membershipCacheKey(userId: string, orgId: string): string {
  return `membership:${userId}:${orgId}`;
}

export async function cacheGetJson<T>(key: string): Promise<T | null> {
  const redis = getRedisClient();
  if (!redis || !isRedisReady()) return null;

  try {
    const raw = await redis.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function cacheSetJson(
  key: string,
  value: unknown,
  ttlSeconds: number
): Promise<void> {
  const redis = getRedisClient();
  if (!redis || !isRedisReady()) return;

  try {
    // EX = expire automatically after ttlSeconds
    await redis.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch {
    // Fail-open: cache write failure should never break an API response
  }
}

export async function invalidateOrgBoardsCache(orgId: string): Promise<void> {
  const redis = getRedisClient();
  if (!redis || !isRedisReady()) return;

  try {
    await redis.del(orgBoardsCacheKey(orgId));
  } catch {
    // Ignore transient cache delete error
  }
}

export async function invalidateMembershipCache(
  userId: string,
  orgId: string
): Promise<void> {
  const redis = getRedisClient();
  if (!redis || !isRedisReady()) return;

  try {
    await redis.del(membershipCacheKey(userId, orgId));
  } catch {
    // Ignore transient cache delete error
  }
}

export { BOARDS_CACHE_TTL_SEC, MEMBERSHIP_CACHE_TTL_SEC };
```

---

### Step 2B: EDIT `apps/backend/src/middleware/authorize.ts` (Cache `requireOrgRole`)

**Why:** `requireOrgRole` is called on almost every single authenticated route. Caching `{ id, userId, orgId, role }` turns a Neon Postgres round-trip into a `< 1 ms` Redis hit.

1. Import cache helpers at the top of `apps/backend/src/middleware/authorize.ts`:
```ts
import {
  cacheGetJson,
  cacheSetJson,
  MEMBERSHIP_CACHE_TTL_SEC,
  membershipCacheKey,
} from "../lib/cache";
```

2. Update `requireOrgRole`:
```ts
export async function requireOrgRole(
    userId: string,
    orgId: string,
    allowedRoles: Role[] = ["OWNER", "ADMIN", "MEMBER"]
) {
    const cacheKey = membershipCacheKey(userId, orgId);
    let membership = await cacheGetJson<{
        id: string;
        userId: string;
        orgId: string;
        role: Role;
    }>(cacheKey);

    if (!membership) {
        membership = await prisma.membership.findUnique({
            where: { userId_orgId: { userId, orgId } },
            select: { id: true, userId: true, orgId: true, role: true },
        });

        if (membership) {
            void cacheSetJson(cacheKey, membership, MEMBERSHIP_CACHE_TTL_SEC);
        }
    }

    if (!membership) {
        throw new AppError(403, "You are not a member of this organization");
    }

    if (!allowedRoles.includes(membership.role)) {
        throw new AppError(403, "Insufficient premissions for this action");
    }

    return membership;
}
```

---

### Step 2C: EDIT `apps/backend/src/routes/board.ts` (Cache `GET /boards` + Invalidate on Board Writes)

1. Import at top of `apps/backend/src/routes/board.ts`:
```ts
import {
  BOARDS_CACHE_TTL_SEC,
  cacheGetJson,
  cacheSetJson,
  invalidateOrgBoardsCache,
  orgBoardsCacheKey,
} from "../lib/cache";
```

2. In **`GET /boards`** (only cache when no search/filter params are set):
```ts
    const isUnfiltered = !search && !priority && !assigneeId && !labelId;
    const cacheKey = orgBoardsCacheKey(orgId);

    if (isUnfiltered) {
      const cachedBoards = await cacheGetJson<unknown[]>(cacheKey);
      if (cachedBoards) {
        return res.status(200).json({ boards: cachedBoards, cached: true });
      }
    }

    const boards = await prisma.board.findMany({ ... });

    if (isUnfiltered) {
      void cacheSetJson(cacheKey, boards, BOARDS_CACHE_TTL_SEC);
    }

    return res.status(200).json({ boards });
```
*(Notice returning `cached: true` temporarily while testing makes it obvious in DevTools / `curl` whether a request hit Redis or Neon! You can remove `cached: true` later if desired.)*

3. Invalidate in **`POST /board`**, **`PUT /board`**, and **`DELETE /board`** right after Prisma succeeds:
   - `POST /board`: `void invalidateOrgBoardsCache(orgId);`
   - `PUT /board`: capture `const { board } = await requireBoardAccess(userId, boardId);` ➔ after update call `void invalidateOrgBoardsCache(board.orgId);`
   - `DELETE /board`: capture `const { board } = await requireBoardAccess(userId, boardId, ["OWNER", "ADMIN"]);` ➔ after delete call `void invalidateOrgBoardsCache(board.orgId);`

---

### Step 2D: Invalidate `boards:org:<orgId>` in Other Mutation Routes

Notice that `requireSectionAccess`, `requireIssueAccess`, and `requireCommentAccess` **already return the parent `orgId`** without any extra DB query! Add `void invalidateOrgBoardsCache(...)` right after each Prisma mutation:

- **`apps/backend/src/routes/section.ts`:**
  - `POST /section`: `const { board } = await requireBoardAccess(userId, boardId);` ➔ `void invalidateOrgBoardsCache(board.orgId);`
  - `PUT /section`: `const { section } = await requireSectionAccess(userId, sectionId);` ➔ `void invalidateOrgBoardsCache(section.board.orgId);`
  - `PUT /section/reorder`: `section` is already captured ➔ `void invalidateOrgBoardsCache(section.board.orgId);`
  - `DELETE /section`: `section` is already captured ➔ `void invalidateOrgBoardsCache(section.board.orgId);`

- **`apps/backend/src/routes/issue.ts`:**
  - `POST /issue`: `section` is already captured ➔ `void invalidateOrgBoardsCache(section.board.orgId);`
  - `PUT /issue`: `existing` is already captured ➔ `void invalidateOrgBoardsCache(existing.board.orgId);`
  - `PUT /issue/move`: `existingIssue` is already captured ➔ `void invalidateOrgBoardsCache(existingIssue.board.orgId);`
  - `deleteIssueHandler`: `issue` is already captured ➔ `void invalidateOrgBoardsCache(issue.board.orgId);`

- **`apps/backend/src/routes/comments.ts`** *(because `_count.comments` is cached inside `GET /boards`!)*:
  - `POST /comment`: `issue` is already captured ➔ `void invalidateOrgBoardsCache(issue.board.orgId);`
  - `deleteCommentHandler`: `comment` is already captured ➔ `void invalidateOrgBoardsCache(comment.issue.board.orgId);`

- **`apps/backend/src/routes/labels.ts`:**
  - `POST /label`: `void invalidateOrgBoardsCache(orgId);`
  - `DELETE /label/:labelId`: `void invalidateOrgBoardsCache(label.orgId);`

- **`apps/backend/src/routes/organization.ts`** *(Invalidate `membership` + `boards` caches!)*:
  - `POST /organization`: `void invalidateMembershipCache(userId, organization.id);`
  - `DELETE /organization`: `void invalidateOrgBoardsCache(orgId);` + `void invalidateMembershipCache(userId, orgId);`
  - `POST /accept`: `void invalidateMembershipCache(userId, invitation.orgId);`
  - `PATCH /membership/role`: `void invalidateMembershipCache(targetUserId, orgId);`
  - `POST /organization/transfer-ownership`: `void invalidateMembershipCache(currentUserId, orgId);` + `void invalidateMembershipCache(newOwnerId, orgId);`
  - `DELETE /membership`: `void invalidateMembershipCache(targetUserId, orgId);`

---

## 7. Stage 3 — Redis Pub/Sub for Horizontally Scalable WebSockets

### Why You Need TWO Redis Connections for Pub/Sub
This is the #1 thing that trips up beginners using Redis Pub/Sub:
- Once a Redis connection runs `SUBSCRIBE flowboard:ws`, Redis puts that TCP socket into **Subscriber Mode**.
- A socket in Subscriber Mode can **only** listen for messages (`subscribe`, `unsubscribe`, `ping`)—calling `PUBLISH`, `GET`, or `SET` on it throws an error!
- **Solution:** Create one client (`pub`) and call `pub.duplicate()` to create a second dedicated listener connection (`sub`).

### How Multi-Server Broadcasts & Sender Exclusion Work
1. Every incoming WebSocket gets a unique `socket.connectionId = crypto.randomUUID()`.
2. When **User A** on `WS-1` drags a card (`issue:dragging`), `WS-1` publishes to Redis channel `"flowboard:ws"`:
   `{ kind: "ephemeral_board_event", boardId, excludeConnectionId: socket.connectionId, message }`
3. **Both `WS-1` and `WS-2`** receive that message from Redis and call `roomManager.broadcast(boardId, message, excludeConnectionId)`:
   - `WS-1` skips User A's socket (`connectionId === excludeConnectionId`) so User A doesn't get echoed back.
   - `WS-2` delivers it to **User B**, even though User A and User B are on completely different WebSocket containers!
4. When `apps/backend` commits a DB change (`issue:moved`, `notification:new`), it publishes directly to `"flowboard:ws"` via Redis (`publish`—zero HTTP call needed!), falling back to the old HTTP `/internal/broadcast` only if `REDIS_URL` is not configured.

---

### Step 3A: Add `REDIS_URL` to `apps/websockets/src/config/env.ts`

Add inside `export const env = { ... }`:
```ts
  REDIS_URL: process.env.REDIS_URL || "",
```

---

### Step 3B: Update `apps/websockets/src/types.ts` & `roomManager.ts`

1. Add `connectionId: string;` to `AuthenticatedSocket` in `apps/websockets/src/types.ts`:
```ts
export interface AuthenticatedSocket extends WebSocket {
  connectionId: string;
  userId: string;
  user: PresenceUser;
  joinedBoards: Set<string>;
  isAlive: boolean;
}
```

2. Update `broadcast` in `apps/websockets/src/roomManager.ts` so it can exclude by **either** `AuthenticatedSocket` OR `excludeConnectionId: string` (needed when messages arrive over Redis Pub/Sub from another WS replica):
```ts
  broadcast(
    boardId: string,
    message: ServerToClientMessage,
    exclude?: AuthenticatedSocket | string
  ): void {
    const room = this.rooms.get(boardId);
    if (!room) {
      return;
    }

    const payload = JSON.stringify(message);
    for (const client of room) {
      const isExcluded =
        typeof exclude === "string"
          ? client.connectionId === exclude
          : client === exclude;

      if (!isExcluded && client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }
```

---

### Step 3C: CREATE `apps/websockets/src/lib/redis.ts`

**Why:** Manages the `pub` / `sub` Redis Pub/Sub pair cleanly for `apps/websockets`, defining the exact shared JSON message union (`WsPubSubPayload`) for board mutations, user notifications, and ephemeral events.

```ts
import Redis from "ioredis";
import { env } from "../config/env";
import type {
  BoardMutationEventType,
  NotificationPayload,
  ServerToClientMessage,
} from "../types";

export const WS_PUBSUB_CHANNEL = "flowboard:ws";

export type WsPubSubPayload =
  | {
      kind: "board_event";
      boardId: string;
      actorUserId: string;
      type: BoardMutationEventType;
      data: unknown;
    }
  | {
      kind: "user_notification";
      userId: string;
      notification: NotificationPayload;
    }
  | {
      kind: "ephemeral_board_event";
      boardId: string;
      excludeConnectionId: string;
      message: ServerToClientMessage;
    };

let pubClient: Redis | null = null;
let subClient: Redis | null = null;

export function isWsRedisEnabled(): boolean {
  return Boolean(env.REDIS_URL);
}

export async function publishWsPubSub(payload: WsPubSubPayload): Promise<boolean> {
  if (!pubClient || pubClient.status !== "ready") {
    return false;
  }

  try {
    await pubClient.publish(WS_PUBSUB_CHANNEL, JSON.stringify(payload));
    return true;
  } catch (err) {
    console.error("WS Redis publish error:", err);
    return false;
  }
}

export function initWsPubSub(
  onMessage: (payload: WsPubSubPayload) => void
): void {
  if (!env.REDIS_URL) {
    console.log("WS REDIS_URL not set; running in single-instance local mode");
    return;
  }

  pubClient = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  subClient = pubClient.duplicate();

  pubClient.on("error", (err) => console.error("WS Redis pub error:", err.message));
  subClient.on("error", (err) => console.error("WS Redis sub error:", err.message));

  // Attach listener ONCE at startup (never inside connection handlers!)
  subClient.on("message", (channel, raw) => {
    if (channel !== WS_PUBSUB_CHANNEL) return;
    try {
      const parsed = JSON.parse(raw) as WsPubSubPayload;
      onMessage(parsed);
    } catch (err) {
      console.error("Invalid WS Pub/Sub JSON:", err);
    }
  });

  void subClient.subscribe(WS_PUBSUB_CHANNEL).then(() => {
    console.log(`WebSockets subscribed to Redis channel: ${WS_PUBSUB_CHANNEL}`);
  });
}
```

---

### Step 3D: EDIT `apps/websockets/src/boardEvents.ts` & `apps/websockets/index.ts`

1. In `apps/websockets/src/boardEvents.ts`:
   Import `isWsRedisEnabled` and `publishWsPubSub` from `./lib/redis`. When handling `issue:dragging` and `comment:typing`, helper `relayEphemeral(boardId, socket, message)` publishes via Redis if enabled (or broadcasts locally if Redis is not enabled):
   ```ts
   async function relayEphemeral(
     boardId: string,
     socket: AuthenticatedSocket,
     message: ServerToClientMessage
   ): Promise<void> {
     if (isWsRedisEnabled()) {
       const published = await publishWsPubSub({
         kind: "ephemeral_board_event",
         boardId,
         excludeConnectionId: socket.connectionId,
         message,
       });
       if (published) return;
     }
     roomManager.broadcast(boardId, message, socket);
   }
   ```
   Also make sure `user_joined` and `user_left` still work? Note: `user_joined` / `user_left` on multi-replica presence can also go through `ephemeral_board_event` (`relayEphemeral`) so Tab 1 on `WS-1` sees Tab 2 on `WS-2` join/leave!

2. In `apps/websockets/index.ts`:
   - Import `crypto` from `"node:crypto"` and set `socket.connectionId = crypto.randomUUID();` inside `setupAuthenticatedSocket`.
   - Call `initWsPubSub(...)` once at startup before `httpServer.listen(...)`:
   ```ts
   initWsPubSub((payload) => {
     if (payload.kind === "board_event") {
       roomManager.broadcast(payload.boardId, {
         type: payload.type,
         boardId: payload.boardId,
         userId: payload.actorUserId,
         data: payload.data,
       });
       return;
     }

     if (payload.kind === "user_notification") {
       roomManager.sendToUser(payload.userId, {
         type: "notification:new",
         notification: payload.notification,
       });
       return;
     }

     if (payload.kind === "ephemeral_board_event") {
       roomManager.broadcast(
         payload.boardId,
         payload.message,
         payload.excludeConnectionId
       );
     }
   });
   ```

---

### Step 3E: EDIT `apps/backend/src/lib/realtime.ts` (Publish via Redis First, HTTP Fallback)

**Why:** When `REDIS_URL` is ready, `apps/backend` publishes straight to Redis (`PUBLISH flowboard:ws ...`) so **every** WS replica receives mutations and notifications. When running without Redis locally, it falls back cleanly to your existing `POST /internal/broadcast` HTTP fetch!

```ts
import { env } from "../config/env";
import { getRedisClient, isRedisReady } from "./redis";

const WS_PUBSUB_CHANNEL = "flowboard:ws";

// Keep BoardRealtimeEventType, EmitBoardEventInput, EmitUserNotificationInput unchanged...

async function publishRealtimePayload(payload: unknown): Promise<void> {
  const redis = getRedisClient();
  if (redis && isRedisReady()) {
    try {
      await redis.publish(WS_PUBSUB_CHANNEL, JSON.stringify(payload));
      return;
    } catch (err) {
      console.error("Redis Pub/Sub push failed, falling back to HTTP:", err);
    }
  }

  // Fallback for non-Redis local dev or transient Redis reconnect
  try {
    const res = await fetch(`${env.WS_INTERNAL_URL}/internal/broadcast`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-secret": env.INTERNAL_WS_SECRET,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3000),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.error(`WS internal push failed (${res.status}):`, text);
    }
  } catch (err) {
    console.error("WS internal push error:", err);
  }
}
```
And replace `await postToWsServer(...)` inside `emitBoardEvent` and `emitUserNotification` with `await publishRealtimePayload(...)`.

---

### Step 3F: EDIT `docker-compose.yml` (Wire `REDIS_URL` into `websockets`)

In `docker-compose.yml`, update the `websockets` service so it connects to Redis and starts after `redis` is healthy:
```yaml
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
      REDIS_URL: redis://redis:6379
    depends_on:
      redis:
        condition: service_healthy
```
*(And in `backend`, keep `depends_on: redis: service_healthy` and `websockets: service_healthy` as-is.)*

---

## 8. Verification & Live Experiments (`redis-cli`)

After implementing Stages 1–3 and rebuilding (`docker compose --env-file .env.docker up --build -d`), run these **4 hands-on experiments** to *see* Redis working live:

### Experiment 1: Watch Redis Commands Live (`MONITOR`)
Open Terminal 1 and run:
```powershell
docker compose --env-file .env.docker exec redis redis-cli MONITOR
```
Now click around FlowBoard (`http://localhost:5173`)! You will literally watch every `INCR`, `EXPIRE`, `GET`, `SET`, `DEL`, and `PUBLISH` scroll past in real time. *(Press `Ctrl+C` when done—don't leave `MONITOR` running in production.)*

### Experiment 2: Inspect Rate-Limit Keys & TTLs
Hit `http://localhost:3001/health` a couple times, then run:
```powershell
docker compose --env-file .env.docker exec redis redis-cli KEYS "rl:*"
docker compose --env-file .env.docker exec redis redis-cli TTL "<paste one rl:api:... key>"
```
*Expected:* You see `rl:api:...` with a countdown TTL under `60` seconds. Restart `backend` (`docker compose --env-file .env.docker restart backend`) and check the key again—it **persists** across the restart!

### Experiment 3: Prove Cache Hit vs Cache Miss + Invalidation
1. Open a board in FlowBoard (`GET /boards?orgId=...`) ➔ `redis-cli KEYS "boards:*"` now shows `boards:org:<orgId>`.
2. Refresh the board ➔ the response returns `"cached": true` (and `MONITOR` shows only `GET`, **zero** Postgres query!).
3. Create or move an issue ➔ `MONITOR` shows `DEL boards:org:<orgId>` immediately.
4. Refresh again ➔ cache miss rebuilds fresh data from Neon!

### Experiment 4: Watch Redis Pub/Sub Fan-Out Live
In Terminal 1, subscribe directly via `redis-cli`:
```powershell
docker compose --env-file .env.docker exec redis redis-cli SUBSCRIBE flowboard:ws
```
Now create or move an issue in FlowBoard! You immediately see `backend`'s published JSON payload arrive on `flowboard:ws` in `redis-cli` AND in the browser at the exact same instant!

*(Optional multi-WS replica test: temporarily change `websockets` ports in `docker-compose.yml` to `"127.0.0.1:3002-3003:3002"`, run `docker compose --env-file .env.docker up -d --scale websockets=2`, connect one browser tab to `:3002` and another to `:3003`, and verify both receive updates from Redis Pub/Sub!)*

---

## 9. Common Mistakes & Interview Takeaways

| Mistake | Why It Breaks | How We Avoided It |
| :--- | :--- | :--- |
| Running `GET`/`PUBLISH` on a `SUBSCRIBE`d client | Redis locks subscribed connections into Subscriber Mode only | Used `pubClient.duplicate()` for `subClient` |
| Sharing 1 `RedisStore` across 3 rate limiters | `express-rate-limit` throws / collides counters across routes | Created separate `RedisStore` with unique `rl:api:`, `rl:auth:`, `rl:otp:` prefixes |
| Caching without invalidation | Users see stale/deleted cards after edits | Added `invalidateOrgBoardsCache` / `invalidateMembershipCache` on every mutation route |
| Blocking requests when Redis is down | Hanging `await redis.get()` crashes or stalls the entire API | Set `enableOfflineQueue: false` + `try/catch` fail-open helpers + `passOnStoreError: true` |
| Caching filtered search queries (`?search=...`) | Low hit rate + unbounded memory growth | Cached only unfiltered `boards:org:<orgId>` |
