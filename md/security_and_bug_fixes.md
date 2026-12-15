# FlowBoard — Security, Concurrency & Reliability Fixes (File-by-File)

> **Scope:** Complete file-by-file fixes for every security loophole, Redis race condition, cache-staleness bug, WebSocket revocation gap, and frontend refetch issue discovered across `apps/backend`, `apps/websockets`, and `apps/frontend` (excluding `.env` values).

---

## Summary Table

| # | Severity | Issue | File(s) |
| :-: | :--- | :--- | :--- |
| 1 | **Critical** | `subClient` inherits `enableOfflineQueue: false` and fails `subscribe()` before TCP connect (and doesn't re-subscribe on Redis restart) | `apps/websockets/src/lib/redis.ts` |
| 2 | **Critical** | `RedisStore` runs `SCRIPT LOAD` before `ioredis` connects when `enableOfflineQueue: false` | `apps/backend/src/lib/redis.ts`, `apps/backend/src/middleware/rateLimiter.ts` |
| 3 | **Critical** | Account takeover: `POST /auth/google` verifies an unverified email without clearing an attacker-set password | `apps/backend/src/routes/auth.ts` |
| 4 | **High** | Case-sensitive email handling allows duplicate accounts (`User@` vs `user@`) | `apps/backend/src/schemas/index.ts`, `apps/backend/src/routes/auth.ts` |
| 5 | **High** | Removed org members keep receiving live WS board broadcasts on already-open sockets | `apps/backend/src/routes/organization.ts`, `apps/websockets/src/lib/redis.ts`, `apps/websockets/src/roomManager.ts`, `apps/websockets/index.ts` |
| 6 | **High** | `BoardPage.tsx` refetches `GET /boards` on every `room_state`, `user_joined`, and `comment:typing` keystroke | `apps/frontend/src/pages/BoardPage.tsx` |
| 7 | **High** | Stale Redis caches after `PATCH /me` (`boards:org:*`) and `DELETE /organization` (ex-members' `membership:*`) | `apps/backend/src/routes/profile.ts`, `apps/backend/src/routes/organization.ts` |
| 8 | **Medium** | Concurrent `/refresh` race throws Prisma `P2025` (`404`) instead of `401` + expired token/OTP rows never cleaned | `apps/backend/src/routes/auth.ts`, `apps/backend/src/lib/tokens.ts` |
| 9 | **Medium** | Fractional indexing saturates after ~52 halvings in one slot + duplicate `labelIds` fails validation + mixed issue update logs | `apps/backend/src/lib/ordering.ts`, `apps/backend/src/schemas/index.ts`, `apps/backend/src/routes/issue.ts` |
| 10 | **Medium** | Missing `trust proxy`, `javascript:` URL allowed in `avatarUrl`, `cached: true` in JSON body, dead `JWT_SECRET` var | `apps/backend/index.ts`, `apps/backend/src/schemas/index.ts`, `apps/backend/src/routes/board.ts`, `apps/backend/src/middleware/auth.ts` |
| 11 | **Low** | Open-redirect check missing on `AuthPage.tsx` + wrong-account UX on `InvitePage.tsx` | `apps/frontend/src/pages/AuthPage.tsx`, `apps/frontend/src/pages/InvitePage.tsx` |

---

## 1. Fix `subClient` Startup & Reconnect Race in WebSockets

### File: `apps/websockets/src/lib/redis.ts`

**Why:**
1. `subClient = pubClient.duplicate()` inherits `enableOfflineQueue: false` from `pubClient`. Calling `subClient.subscribe(...)` immediately before the TCP handshake finishes throws `Stream isn't writeable and enableOfflineQueue options is false`—silently preventing WebSockets from ever receiving Redis Pub/Sub events!
2. Using `subClient.on("ready", ...)` with `enableOfflineQueue: true` guarantees it subscribes as soon as Redis connects **and automatically re-subscribes if Redis ever restarts**.
3. Also adds `"force_leave_org"` to `WsPubSubPayload` so Fix #5 can evict removed org members immediately.

**Replace `apps/websockets/src/lib/redis.ts`:**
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
    }
  | {
      kind: "force_leave_org";
      userId: string;
      boardIds: string[];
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

  // Publisher fails fast if Redis is offline
  pubClient = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });

  // Subscriber queues subscribe commands cleanly and re-subscribes on every reconnect
  subClient = pubClient.duplicate({
    enableOfflineQueue: true,
    maxRetriesPerRequest: null,
  });

  pubClient.on("error", (err) => console.error("WS Redis pub error:", err.message));
  subClient.on("error", (err) => console.error("WS Redis sub error:", err.message));

  subClient.on("message", (channel, raw) => {
    if (channel !== WS_PUBSUB_CHANNEL) return;
    try {
      const parsed = JSON.parse(raw) as WsPubSubPayload;
      onMessage(parsed);
    } catch (err) {
      console.error("Invalid WS Pub/Sub JSON:", err);
    }
  });

  subClient.on("ready", () => {
    void subClient?.subscribe(WS_PUBSUB_CHANNEL).then(() => {
      console.log(`WebSockets subscribed to Redis channel: ${WS_PUBSUB_CHANNEL}`);
    });
  });
}
```

---

## 2. Fix `rate-limit-redis` Startup Race & Reverse Proxy IP

### File 2A: `apps/backend/src/lib/redis.ts`

**Why:** `rate-limit-redis` runs `SCRIPT LOAD` at module import time when `new RedisStore(...)` is created, which collides with `enableOfflineQueue: false` on the cache client. Giving `rateLimiter.ts` a dedicated client with `enableOfflineQueue: true` solves the startup race while keeping cache reads/writes fail-fast (`enableOfflineQueue: false`).

**Add `getRateLimitRedisClient` to `apps/backend/src/lib/redis.ts`:**
```ts
let rateLimitClient: Redis | null = null;

export function getRateLimitRedisClient(): Redis | null {
  if (!env.REDIS_URL) {
    return null;
  }

  if (!rateLimitClient) {
    rateLimitClient = new Redis(env.REDIS_URL, {
      enableOfflineQueue: true,
      maxRetriesPerRequest: 2,
      retryStrategy(times) {
        return Math.min(times * 200, 3000);
      },
    });

    rateLimitClient.on("error", (err) => {
      console.error("Backend rate-limit Redis error:", err.message);
    });
  }

  return rateLimitClient;
}
```

### File 2B: `apps/backend/src/middleware/rateLimiter.ts`

**Update `buildStore` import and call:**
```ts
import { getRateLimitRedisClient } from "../lib/redis";

function buildStore(prefix: string) {
  const redis = getRateLimitRedisClient();
  if (!redis) {
    return undefined;
  }

  return new RedisStore({
    prefix,
    sendCommand: (command: string, ...args: string[]) =>
      redis.call(command, ...args) as Promise<RedisReply>,
  });
}
```

### File 2C: `apps/backend/index.ts`

**Why:** Behind Nginx/Render/Cloudflare, `req.ip` is the proxy's IP unless `trust proxy` is enabled, causing `apiLimiter` / `authLimiter` to share one quota across all users.

**Add right after `const app = express();`:**
```ts
app.set("trust proxy", 1);
```

---

## 3. Fix Auth Loopholes (Account Takeover, Case Sensitivity, Token Race & Cleanup)

### File 3A: `apps/backend/src/schemas/index.ts`

**Why:**
1. Normalize all `email` inputs (`trim().toLowerCase().email()`) so `User@gmail.com` and `user@gmail.com` cannot register as two accounts.
2. Restrict `avatarUrl` to `http://` or `https://` (`z.string().url()` otherwise accepts `javascript:` URIs!).
3. Deduplicate `labelIds` so `["lbl1", "lbl1"]` never fails Prisma's `count !== labelIds.length` check.

**Add shared schema helpers at the top of `apps/backend/src/schemas/index.ts` (right after `parseInput`) and use them:**
```ts
const normalizedEmail = z.string().trim().toLowerCase().email("Valid email is required");

const safeHttpUrl = z
  .string()
  .trim()
  .url("Valid URL is required")
  .refine(
    (val) => val.startsWith("https://") || val.startsWith("http://"),
    "Avatar URL must start with http:// or https://"
  );
```
Use `normalizedEmail` in `signupSchema`, `signinSchema`, `verifyOtpSchema`, `resendOtpSchema`, `forgotPasswordSchema`, `resetPasswordSchema`, and `inviteSchema`.  
Update `updateProfileSchema`:
```ts
export const updateProfileSchema = z.object({
  name: z.string().trim().min(1, "Name cannot be empty").max(80).optional(),
  avatarUrl: safeHttpUrl.nullable().optional(),
});
```
Update `labelIds` in `createIssueSchema` and `updateIssueSchema`:
```ts
  labelIds: z
    .array(z.string().min(1))
    .transform((ids) => Array.from(new Set(ids)))
    .optional(),
```

### File 3B: `apps/backend/src/lib/tokens.ts`

**Why:** Expired `RefreshToken` rows accumulate forever if users don't click Logout. Cleaning up expired tokens for that `userId` inside `issueSessionTokens` keeps the table small with zero background cron needed.

**Inside `issueSessionTokens` (before `prisma.refreshToken.create`):**
```ts
    await prisma.refreshToken.deleteMany({
      where: { userId, expiresAt: { lt: new Date() } },
    });
```

### File 3C: `apps/backend/src/routes/auth.ts`

**Why:**
1. **`POST /auth/google` account takeover fix:** If an existing account has `isVerified === false`, an attacker may have pre-registered it with their own password. Clear `password: null` when Google verifies ownership of that email! Also lowercase `payload.email`.
2. **`POST /refresh` concurrency fix:** If two tabs hit `/refresh` simultaneously, `prisma.refreshToken.delete` throws `P2025` (`404`) on the loser. Using `deleteMany` and checking `count === 0` returns a clean `401`.

**Edits in `apps/backend/src/routes/auth.ts`:**
1. In `POST /auth/google`:
```ts
    const email = payload.email.toLowerCase();
    const googleId = payload.sub;
    const name = payload.name || null;
    const avatarUrl = payload.picture || null;

    let user = await prisma.user.findUnique({ where: { email } });
    let isNewUser = false;

    if (!user) {
      isNewUser = true;
      user = await prisma.user.create({
        data: {
          email,
          googleId,
          name,
          avatarUrl,
          isVerified: true,
        },
      });
    } else {
      const wasUnverified = !user.isVerified;
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          googleId: user.googleId ?? googleId,
          name: user.name ?? name,
          avatarUrl: user.avatarUrl ?? avatarUrl,
          isVerified: true,
          // Prevent pre-registration password takeover if an attacker registered this email unverified
          ...(wasUnverified && { password: null }),
        },
      });

      if (wasUnverified) {
        await prisma.otpCode.deleteMany({
          where: { email, purpose: "SIGNUP_VERIFY" },
        });
      }
    }
```
2. In `POST /refresh`:
```ts
    // Rotate token atomically: prevent P2025 if two requests race on the same refresh token
    const deleted = await prisma.refreshToken.deleteMany({
      where: { id: stored.id },
    });
    if (deleted.count === 0) {
      clearRefreshCookie(res);
      throw new AppError(401, "Refresh token already used");
    }
```

### File 3D: `apps/backend/src/middleware/auth.ts`

**Why:** Remove dead `JWT_SECRET` line 5 and validate `typeof decoded.userId === "string"`.

**Replace lines 5 and 30–34:**
```ts
// Remove line 5: const JWT_SECRET = ...

    try {
      const decoded = jwt.verify(token, env.JWT_SECRET) as { userId?: unknown };
      if (typeof decoded.userId !== "string" || !decoded.userId) {
        return res.status(401).json({ error: "invalid or expired token" });
      }
      req.userId = decoded.userId;
      next();
    } catch {
      return res.status(401).json({
        error: "invalid or expired token",
      });
    }
```

---

## 4. Fix Stale Caches & Immediate WS Revocation

### File 4A: `apps/backend/src/lib/realtime.ts`

**Why:** Adds `emitForceLeaveOrg({ userId, boardIds })` so removing a member or deleting an org immediately kicks their active WebSocket connections out of those boards instead of letting them watch updates until reload.

**Add at the bottom of `apps/backend/src/lib/realtime.ts`:**
```ts
export async function emitForceLeaveOrg({
  userId,
  boardIds,
}: {
  userId: string;
  boardIds: string[];
}): Promise<void> {
  if (boardIds.length === 0) return;
  await publishRealtimePayload({
    kind: "force_leave_org",
    userId,
    boardIds,
  });
}
```
*(And in `apps/websockets/src/internalHandler.ts`, add `else if (body.kind === "force_leave_org")` if you also want the HTTP fallback path to support eviction when `REDIS_URL` is unset.)*

### File 4B: `apps/websockets/src/roomManager.ts`

**Why:** Adds `evictUserFromBoards(userId, boardIds)` to remove a kicked user's sockets from those board rooms and notify remaining peers with `user_left`.

**Add to `RoomManager` in `apps/websockets/src/roomManager.ts`:**
```ts
  evictUserFromBoards(userId: string, boardIds: string[]): void {
    const sockets = this.userSockets.get(userId);
    if (!sockets) return;

    for (const boardId of boardIds) {
      for (const socket of sockets) {
        if (!socket.joinedBoards.has(boardId)) continue;

        const { wentOffline } = this.leaveRoom(boardId, socket);
        this.send(socket, {
          type: "error",
          message: "Your access to this workspace was revoked",
        });

        if (wentOffline) {
          this.broadcast(boardId, {
            type: "user_left",
            boardId,
            userId,
          });
        }
      }
    }
  }
```

### File 4C: `apps/websockets/index.ts`

**Inside `initWsPubSub(...)`, handle `"force_leave_org"`:**
```ts
  if (payload.kind === "force_leave_org") {
    roomManager.evictUserFromBoards(payload.userId, payload.boardIds);
  }
```

### File 4D: `apps/backend/src/routes/organization.ts`

**Why:**
1. **`DELETE /organization`:** Currently only invalidates the owner's `membership` cache—all other ex-members keep stale cached memberships for 5 minutes. Query members + board IDs *before* deleting the org, invalidate everyone's membership cache, and evict everyone's active WS rooms.
2. **`DELETE /membership`:** Also call `emitForceLeaveOrg` for the removed `targetUserId` so their live WS connection stops receiving board events immediately.

**Import `emitForceLeaveOrg` in `apps/backend/src/routes/organization.ts`:**
```ts
import { emitForceLeaveOrg } from "../lib/realtime";
```

**Update `DELETE /organization`:**
```ts
  await requireOrgRole(userId, orgId, ["OWNER"]);

  const [orgMembers, orgBoards] = await Promise.all([
    prisma.membership.findMany({
      where: { orgId },
      select: { userId: true },
    }),
    prisma.board.findMany({
      where: { orgId },
      select: { id: true },
    }),
  ]);

  await prisma.organization.delete({ where: { id: orgId } });

  void invalidateOrgBoardsCache(orgId);
  const boardIds = orgBoards.map((b) => b.id);
  for (const m of orgMembers) {
    void invalidateMembershipCache(m.userId, orgId);
    void emitForceLeaveOrg({ userId: m.userId, boardIds });
  }
```

**Update `DELETE /membership` (right after `await prisma.membership.delete(...)`):**
```ts
  const orgBoards = await prisma.board.findMany({
    where: { orgId },
    select: { id: true },
  });
  void emitForceLeaveOrg({
    userId: targetUserId,
    boardIds: orgBoards.map((b) => b.id),
  });
```

### File 4E: `apps/backend/src/routes/profile.ts`

**Why:** Updating `name` or `avatarUrl` leaves cached `boards:org:<orgId>` assignee cards stale for up to 2 minutes.

**Import `invalidateOrgBoardsCache` and update `PATCH /me` (after `prisma.user.update`):**
```ts
import { invalidateOrgBoardsCache } from "../lib/cache";

    const memberships = await prisma.membership.findMany({
      where: { userId },
      select: { orgId: true },
    });
    for (const m of memberships) {
      void invalidateOrgBoardsCache(m.orgId);
    }
```

---

## 5. Fix Fractional Indexing Saturation, Issue Activity & Cleanups

### File 5A: `apps/backend/src/lib/ordering.ts` & `apps/backend/src/routes/issue.ts`

**Why:**
1. Repeatedly halving `(prev + next) / 2` ~52 times in the same slot hits IEEE-754 float precision limits (`midpoint === prev` or `midpoint === next`), causing position ties.
2. In `PUT /issue`, editing *both* `title` and `assigneeId` currently logs `ISSUE_ASSIGNED` and skips `ISSUE_UPDATED`.

**Add `needsRebalance` helper in `apps/backend/src/lib/ordering.ts`:**
```ts
export function needsPositionRebalance(
  prevPosition?: number | null,
  nextPosition?: number | null
): boolean {
  if (prevPosition == null || nextPosition == null) {
    return false;
  }
  return Math.abs(nextPosition - prevPosition) < 1e-6;
}
```
And in `apps/backend/src/routes/issue.ts`:
- Inside `PUT /issue/move`, if `needsPositionRebalance(prevIssue?.position, nextIssue?.position)` is true, re-space all issues in `toSectionId` back to `1000, 2000, 3000...` before placing the moved card.
- Inside `PUT /issue`, separate the two activity checks instead of `if ... else`:
```ts
  const assigneeChanged =
    assigneeId !== undefined && assigneeId !== existing.assigneeId;
  const fieldsChanged =
    title !== undefined ||
    description !== undefined ||
    priority !== undefined ||
    dueDate !== undefined ||
    labelIds !== undefined;

  if (assigneeChanged) {
    void logActivity({ ... }); // ISSUE_ASSIGNED
    if (assigneeId) {
      void notifyUser({ ... });
    }
  }
  if (fieldsChanged || !assigneeChanged) {
    void logActivity({ ... }); // ISSUE_UPDATED
  }
```

### File 5B: `apps/backend/src/routes/board.ts`

**Why:** Replace the `{ boards: cachedBoards, cached: true }` JSON field with a standard `X-Cache` HTTP header (`HIT` / `MISS`), keeping response JSON identical whether cached or uncached.

**In `GET /boards`:**
```ts
    if (isUnfiltered) {
      const cachedBoards = await cacheGetJson<unknown[]>(cacheKey);
      if (cachedBoards) {
        res.setHeader("X-Cache", "HIT");
        return res.status(200).json({ boards: cachedBoards });
      }
    }

    const boards = await prisma.board.findMany({ ... });

    if (isUnfiltered) {
      void cacheSetJson(cacheKey, boards, BOARDS_CACHE_TTL_SEC);
      res.setHeader("X-Cache", "MISS");
    }

    return res.status(200).json({ boards });
```

### File 5C: `apps/backend/src/middleware/authorize.ts`

**Minor typo fix on line 49:**
```ts
    if (!allowedRoles.includes(membership.role)) {
      throw new AppError(403, "Insufficient permissions for this action");
    }
```

---

## 6. Fix Frontend Refetch Storm, Drag Trigger & Open Redirect

### File 6A: `apps/frontend/src/pages/BoardPage.tsx`

**Why:**
1. **Refetch storm:** Currently `if ("boardId" in msg && msg.boardId === boardId) void loadBoard();` fires on `room_state`, `user_joined`, and every single `comment:typing` keystroke! Restrict `loadBoard()` strictly to persisted mutation events.
2. **Column drag interference:** Moving `draggable` from the entire column wrapper onto the column header prevents accidental column drags when selecting text or dragging cards near column edges.

**Add a mutation-event set at the top of `apps/frontend/src/pages/BoardPage.tsx` and update `subscribe`:**
```ts
const BOARD_RELOAD_EVENTS = new Set<string>([
  "board:updated",
  "section:created",
  "section:updated",
  "section:reordered",
  "section:deleted",
  "issue:created",
  "issue:updated",
  "issue:moved",
  "issue:deleted",
  "comment:created",
  "comment:deleted",
]);
```
Inside `subscribe((msg) => { ... })`:
```ts
      if (
        BOARD_RELOAD_EVENTS.has(msg.type) &&
        "boardId" in msg &&
        msg.boardId === boardId
      ) {
        void loadBoard();
      }
```

### File 6B: `apps/frontend/src/pages/AuthPage.tsx`

**Why:** Reject external or protocol-relative `?redirect=` values (`//evil.com` or `https://evil.com`).

**Replace line 39 (`const redirectTo = ...`):**
```ts
  const rawRedirect = searchParams.get("redirect") || "/orgs";
  const redirectTo =
    rawRedirect.startsWith("/") && !rawRedirect.startsWith("//")
      ? rawRedirect
      : "/orgs";
```

### File 6C: `apps/frontend/src/pages/InvitePage.tsx`

**Why:** If a user is signed in with Account A (`personal@gmail.com`) and opens an invite sent to Account B (`work@company.com`), `POST /accept` returns `403`. Adding a **"Switch account"** button lets them sign out and immediately return to `/invite?token=...`.

**Destructure `signout` from `useAuth()` and add below the error banner:**
```tsx
            {error && (
              <button
                type="button"
                onClick={() => void signout()}
                className="mt-3 text-xs font-medium text-indigo-600 hover:text-indigo-700"
              >
                Switch account
              </button>
            )}
```
