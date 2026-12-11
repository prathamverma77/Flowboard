# Phase 5 Implementation Guide: Production WebSockets Upgrade (`apps/websockets` & `apps/backend`)

> **Scope:** Implements **Phase 5** of [backend_v2_roadmap.md](../backend_v2_roadmap.md) across `apps/websockets` and `apps/backend`.  
> Every file includes **why it exists**, **what it changes**, and **complete TypeScript code** compatible with `strict: true`, `verbatimModuleSyntax: true`, and `noUncheckedIndexedAccess: true`.

---

## Table of Contents
1. [What Phase 5 Adds & Why](#1-what-phase-5-adds--why)
2. [Environment Variables Needed](#2-environment-variables-needed)
3. [File Map (Created vs. Edited)](#3-file-map-created-vs-edited)
4. [Step 1 — WebSocket Server Upgrades (`apps/websockets`)](#4-step-1--websocket-server-upgrades-appswebsockets)
   - [CREATE: `apps/websockets/src/config/env.ts`](#create-appswebsocketssrcconfigenvts)
   - [EDIT: `apps/websockets/src/types.ts`](#edit-appswebsocketssrctypests)
   - [EDIT: `apps/websockets/src/auth.ts`](#edit-appswebsocketssrcauthts)
   - [EDIT: `apps/websockets/src/roomManager.ts`](#edit-appswebsocketssrcroommanagerts)
   - [EDIT: `apps/websockets/src/boardEvents.ts`](#edit-appswebsocketssrcboardeventsts)
   - [CREATE: `apps/websockets/src/internalHandler.ts`](#create-appswebsocketssrcinternalhandlerts)
   - [EDIT: `apps/websockets/index.ts`](#edit-appswebsocketsindexts)
5. [Step 2 — Server-Authoritative Push from Backend (`apps/backend`)](#5-step-2--server-authoritative-push-from-backend-appsbackend)
   - [EDIT: `apps/backend/src/config/env.ts`](#edit-appsbackendsrcconfigenvts)
   - [CREATE: `apps/backend/src/lib/realtime.ts`](#create-appsbackendsrclibrealtimets)
   - [EDIT: `apps/backend/src/lib/notifications.ts`](#edit-appsbackendsrclibnotificationsts)
   - [EDIT: `apps/backend/src/routes/board.ts`](#edit-appsbackendsrcroutesboardts)
   - [EDIT: `apps/backend/src/routes/section.ts`](#edit-appsbackendsrcroutessectionts)
   - [EDIT: `apps/backend/src/routes/issue.ts`](#edit-appsbackendsrcroutesissuets)
   - [EDIT: `apps/backend/src/routes/comments.ts`](#edit-appsbackendsrcroutescommentsts)
6. [WebSocket Protocol Cheat Sheet (For Frontend)](#6-websocket-protocol-cheat-sheet-for-frontend)
7. [Verification Checklist](#7-verification-checklist)

---

## 1. What Phase 5 Adds & Why

```mermaid
flowchart LR
    Client["Frontend Client"] <-->|"WS :3002 (JWT Handshake, Rich Presence, Typing/Dragging)"| WS["apps/websockets :3002"]
    Client -->|"REST :3001 (Mutations)"| API["apps/backend :3001"]
    API -->|"Prisma Commit"| DB[("Neon PostgreSQL")]
    API -->|"POST /internal/broadcast (x-internal-secret)"| WS
```

| Feature | Problem Before Phase 5 | How Phase 5 Solves It |
| :--- | :--- | :--- |
| **Rich User Presence** | `room_state` and `user_joined` only sent raw `userId` strings (`["cm123..."]`), so the UI couldn't show names or avatars. | On WS handshake (`upgrade`), `apps/websockets` verifies the JWT **and** loads `{ id, email, name, avatarUrl }` from Postgres once. Rooms broadcast full `PresenceUser` objects. |
| **Server-Authoritative Broadcasts** | Clients sent `issue:moved`, `issue:deleted`, etc. over WS directly after REST calls—anyone with a WS connection could spoof fake board updates without touching Postgres. | `apps/websockets` exposes `POST /internal/broadcast` (protected by `INTERNAL_WS_SECRET`) on the same HTTP server (`:3002`). `apps/backend` pushes verified events right after Prisma commits, and clients can no longer spoof DB mutation events. |
| **Live In-App Notifications** | `Notification` rows were saved in Postgres, but users had to refresh or poll `GET /notifications` to see them. | `roomManager` tracks `userSockets` (`Map<userId, Set<AuthenticatedSocket>>`). Whenever `notifyUser()` saves a notification, it pushes `notification:new` to that user immediately across all open tabs—even if they aren't viewing a board. |
| **Ephemeral Collaboration Events** | No live feedback while dragging cards or typing comments. | Clients can send `issue:dragging` and `comment:typing` over WS. These never hit Postgres and are broadcast (excluding sender) to peers in the same board room. |

> **Packages needed:** None! Uses Node's built-in `node:http` & `node:crypto`, native `fetch`, and your existing `ws`, `jsonwebtoken`, and `db` packages.

---

## 2. Environment Variables Needed

Add these to your local `.env` files (for production, **always** set strong random secrets):

**`apps/backend/.env`**
```env
WS_INTERNAL_URL=http://localhost:3002
INTERNAL_WS_SECRET=flowboard_internal_ws_secret_dev_123
```

**`apps/websockets/.env`**
```env
WS_PORT=3002
JWT_SECRET=flowboard_jwt_secret_dev_123
INTERNAL_WS_SECRET=flowboard_internal_ws_secret_dev_123
```

> **Important:** `JWT_SECRET` and `INTERNAL_WS_SECRET` **must match** between `apps/backend` and `apps/websockets`.

---

## 3. File Map (Created vs. Edited)

```text
apps/websockets/
├── index.ts                              [EDIT] Single HTTP + WS server (handles upgrade auth + /internal/broadcast)
└── src/
    ├── config/
    │   └── env.ts                        [CREATE] Validates WS_PORT, JWT_SECRET, INTERNAL_WS_SECRET
    ├── types.ts                          [EDIT] PresenceUser, NotificationPayload, ephemeral client events, WS protocol types
    ├── auth.ts                           [EDIT] Authenticate JWT + load PresenceUser from Postgres on handshake
    ├── roomManager.ts                    [EDIT] Rich PresenceUser rooms + userSockets map for targeted notifications
    ├── boardEvents.ts                    [EDIT] Allow join/leave + ephemeral events only; block client-spoofed DB mutations
    └── internalHandler.ts                [CREATE] Secret-protected POST /internal/broadcast + GET /health HTTP handler

apps/backend/
└── src/
    ├── config/
    │   └── env.ts                        [EDIT] Add WS_INTERNAL_URL and INTERNAL_WS_SECRET
    ├── lib/
    │   ├── realtime.ts                   [CREATE] Non-blocking emitBoardEvent() & emitUserNotification() helpers
    │   └── notifications.ts              [EDIT] Auto-push notification:new via emitUserNotification() after DB insert
    └── routes/
        ├── board.ts                      [EDIT] Emit board:updated on PUT /board
        ├── section.ts                    [EDIT] Emit section:created, section:updated, section:reordered, section:deleted
        ├── issue.ts                      [EDIT] Emit issue:created, issue:updated, issue:moved, issue:deleted
        └── comments.ts                   [EDIT] Emit comment:created, comment:updated, comment:deleted
```

---

## 4. Step 1 — WebSocket Server Upgrades (`apps/websockets`)

### CREATE: `apps/websockets/src/config/env.ts`

**Why:** Centralizes `WS_PORT`, `JWT_SECRET`, and `INTERNAL_WS_SECRET` and fails fast in production if secrets are missing—matching `apps/backend/src/config/env.ts`.

```ts
function getRequiredSecret(name: string, devFallback: string): string {
  const value = process.env[name];
  if (value && value.length > 0) {
    return value;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return devFallback;
}

export const env = {
  WS_PORT: Number(process.env.WS_PORT) || 3002,
  NODE_ENV: process.env.NODE_ENV || "development",
  JWT_SECRET: getRequiredSecret("JWT_SECRET", "flowboard_jwt_secret_dev_123"),
  INTERNAL_WS_SECRET: getRequiredSecret(
    "INTERNAL_WS_SECRET",
    "flowboard_internal_ws_secret_dev_123"
  ),
};
```

---

### EDIT: `apps/websockets/src/types.ts`

**Why:**
- Replaces raw `string` user IDs in `room_state` / `user_joined` with `PresenceUser` (`{ id, email, name, avatarUrl }`).
- Adds `section:reordered` to `BoardMutationEventType`.
- Separates **server-authoritative DB mutation events** (sent only by `apps/backend`) from **ephemeral client collaboration events** (`issue:dragging`, `comment:typing`).
- Adds `notification:new` for user-targeted real-time notifications.

```ts
import type { WebSocket } from "ws";

export interface PresenceUser {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
}

export interface NotificationPayload {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  link: string | null;
  isRead: boolean;
  createdAt: Date | string;
}

export interface AuthenticatedSocket extends WebSocket {
  userId: string;
  user: PresenceUser;
  joinedBoards: Set<string>;
  isAlive: boolean;
}

// Server-authoritative events emitted ONLY by apps/backend after Postgres commits
export type BoardMutationEventType =
  | "board:updated"
  | "section:created"
  | "section:updated"
  | "section:reordered"
  | "section:deleted"
  | "issue:created"
  | "issue:updated"
  | "issue:moved"
  | "issue:deleted"
  | "comment:created"
  | "comment:updated"
  | "comment:deleted";

// Ephemeral UI-only events sent by clients (never persisted to Postgres)
export type ClientToServerMessage =
  | {
      type: "join_board";
      boardId: string;
    }
  | {
      type: "leave_board";
      boardId: string;
    }
  | {
      type: "issue:dragging";
      boardId: string;
      issueId: string;
      isDragging: boolean;
    }
  | {
      type: "comment:typing";
      boardId: string;
      issueId: string;
      isTyping: boolean;
    };

export type ServerToClientMessage =
  | {
      type: "room_state";
      boardId: string;
      users: PresenceUser[];
    }
  | {
      type: "user_joined";
      boardId: string;
      user: PresenceUser;
    }
  | {
      type: "user_left";
      boardId: string;
      userId: string;
    }
  | {
      type: BoardMutationEventType;
      boardId: string;
      userId: string;
      data: unknown;
    }
  | {
      type: "issue:dragging";
      boardId: string;
      issueId: string;
      isDragging: boolean;
      user: PresenceUser;
    }
  | {
      type: "comment:typing";
      boardId: string;
      issueId: string;
      isTyping: boolean;
      user: PresenceUser;
    }
  | {
      type: "notification:new";
      notification: NotificationPayload;
    }
  | {
      type: "error";
      message: string;
    };
```

---

### EDIT: `apps/websockets/src/auth.ts`

**Why:**
- Reads `JWT_SECRET` from `./config/env`.
- Adds `authenticateWsConnection(req)` which verifies the JWT token **and** fetches `{ id, email, name, avatarUrl }` from Postgres once at connection time. If the user doesn't exist in DB, the handshake is rejected with `401`.

```ts
import type { IncomingMessage } from "node:http";
import jwt from "jsonwebtoken";
import { prisma } from "db";
import { env } from "./config/env";
import type { PresenceUser } from "./types";

export function verifyWsToken(req: IncomingMessage): string | null {
  try {
    const requestUrl = req.url || "/";
    const url = new URL(requestUrl, "http://localhost");
    const token = url.searchParams.get("token");

    if (!token) {
      return null;
    }

    const decoded = jwt.verify(token, env.JWT_SECRET) as { userId?: string };
    return typeof decoded.userId === "string" ? decoded.userId : null;
  } catch {
    return null;
  }
}

/**
 * Verifies the WS token AND loads rich user profile once on handshake.
 * Prevents stale names/avatars without hitting Postgres on every broadcast.
 */
export async function authenticateWsConnection(
  req: IncomingMessage
): Promise<PresenceUser | null> {
  const userId = verifyWsToken(req);
  if (!userId) {
    return null;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        avatarUrl: true,
      },
    });
    return user;
  } catch (err) {
    console.error("WS user lookup failed:", err);
    return null;
  }
}

export async function canAccessBoard(
  userId: string,
  boardId: string
): Promise<boolean> {
  try {
    const board = await prisma.board.findUnique({
      where: { id: boardId },
      select: { orgId: true },
    });

    if (!board) {
      return false;
    }

    const membership = await prisma.membership.findUnique({
      where: {
        userId_orgId: {
          userId,
          orgId: board.orgId,
        },
      },
      select: { id: true },
    });
    return Boolean(membership);
  } catch (err) {
    console.error("Board access check failed:", err);
    return false;
  }
}
```

---

### EDIT: `apps/websockets/src/roomManager.ts`

**Why:**
- Adds `userSockets` (`Map<userId, Set<AuthenticatedSocket>>`) via `registerUserSocket` / `unregisterUserSocket` so notifications can be pushed to a user across all open tabs—even when they aren't inside a board room.
- Updates `getOnlineUsers(boardId)` to return deduplicated `PresenceUser[]` instead of raw `string[]`.
- Adds `sendToUser(userId, message)` to deliver `notification:new` events directly.

```ts
import { WebSocket } from "ws";
import type {
  AuthenticatedSocket,
  PresenceUser,
  ServerToClientMessage,
} from "./types";

class RoomManager {
  // boardId -> set of connected sockets viewing that board
  private rooms = new Map<string, Set<AuthenticatedSocket>>();

  // userId -> all active sockets for that user (for global notifications)
  private userSockets = new Map<string, Set<AuthenticatedSocket>>();

  registerUserSocket(socket: AuthenticatedSocket): void {
    let sockets = this.userSockets.get(socket.userId);
    if (!sockets) {
      sockets = new Set<AuthenticatedSocket>();
      this.userSockets.set(socket.userId, sockets);
    }
    sockets.add(socket);
  }

  unregisterUserSocket(socket: AuthenticatedSocket): void {
    const sockets = this.userSockets.get(socket.userId);
    if (!sockets) {
      return;
    }

    sockets.delete(socket);
    if (sockets.size === 0) {
      this.userSockets.delete(socket.userId);
    }
  }

  /**
   * Adds a socket to a board room.
   * Returns `isFirstConnectionForUser` = true only if this user wasn't already
   * present in the room (e.g. from another browser tab).
   */
  joinRoom(
    boardId: string,
    socket: AuthenticatedSocket
  ): { isFirstConnectionForUser: boolean } {
    let room = this.rooms.get(boardId);
    if (!room) {
      room = new Set<AuthenticatedSocket>();
      this.rooms.set(boardId, room);
    }

    const alreadyInRoom = Array.from(room).some(
      (client) => client.userId === socket.userId && client !== socket
    );

    room.add(socket);
    socket.joinedBoards.add(boardId);
    return { isFirstConnectionForUser: !alreadyInRoom };
  }

  /**
   * Removes a socket from a specific board room and cleans up empty rooms.
   * Returns `wentOffline` = true only if the user has no other open tabs in this room.
   */
  leaveRoom(
    boardId: string,
    socket: AuthenticatedSocket
  ): { wentOffline: boolean } {
    socket.joinedBoards.delete(boardId);

    const room = this.rooms.get(boardId);
    if (!room) {
      return { wentOffline: false };
    }
    room.delete(socket);

    if (room.size === 0) {
      this.rooms.delete(boardId);
      return { wentOffline: true };
    }

    const stillHasTabOpen = Array.from(room).some(
      (client) => client.userId === socket.userId
    );

    return { wentOffline: !stillHasTabOpen };
  }

  // Removes a disconnecting socket from every board room it had joined
  leaveAllRooms(
    socket: AuthenticatedSocket
  ): Array<{ boardId: string; wentOffline: boolean }> {
    const results: Array<{ boardId: string; wentOffline: boolean }> = [];
    const boardsToLeave = Array.from(socket.joinedBoards);

    for (const boardId of boardsToLeave) {
      const { wentOffline } = this.leaveRoom(boardId, socket);
      results.push({ boardId, wentOffline });
    }
    return results;
  }

  // Returns deduplicated list of online PresenceUser objects currently in a board room
  getOnlineUsers(boardId: string): PresenceUser[] {
    const room = this.rooms.get(boardId);
    if (!room) {
      return [];
    }

    const uniqueUsers = new Map<string, PresenceUser>();
    for (const client of room) {
      if (!uniqueUsers.has(client.user.id)) {
        uniqueUsers.set(client.user.id, client.user);
      }
    }

    return Array.from(uniqueUsers.values());
  }

  // Sends a typed message to a single socket safely
  send(socket: AuthenticatedSocket, message: ServerToClientMessage): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }

  // Sends a typed message to every open tab belonging to a specific user
  sendToUser(userId: string, message: ServerToClientMessage): void {
    const sockets = this.userSockets.get(userId);
    if (!sockets) {
      return;
    }

    const payload = JSON.stringify(message);
    for (const client of sockets) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }

  // Broadcasts a typed message to everyone in a board room (optionally excluding sender)
  broadcast(
    boardId: string,
    message: ServerToClientMessage,
    excludeSocket?: AuthenticatedSocket
  ): void {
    const room = this.rooms.get(boardId);
    if (!room) {
      return;
    }

    const payload = JSON.stringify(message);
    for (const client of room) {
      if (client !== excludeSocket && client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }
}

export const roomManager = new RoomManager();
```

---

### EDIT: `apps/websockets/src/boardEvents.ts`

**Why:**
- **Closes the WS spoofing vulnerability:** Removes client-to-server `MUTATION_EVENTS` relaying. If a client sends `issue:created` or `issue:deleted` directly over WS, the server rejects it—those events now originate **only** from `apps/backend` via `/internal/broadcast`.
- Sends rich `PresenceUser` objects on `room_state` and `user_joined`.
- Handles ephemeral collaboration events (`issue:dragging` and `comment:typing`), validating fields and broadcasting them (excluding the sender socket) with `user: socket.user`.

```ts
import type { RawData } from "ws";
import { canAccessBoard } from "./auth";
import { roomManager } from "./roomManager";
import type { AuthenticatedSocket, ClientToServerMessage } from "./types";

function isValidBaseMessage(
  payload: unknown
): payload is { type: string; boardId: string } & Record<string, unknown> {
  if (!payload || typeof payload !== "object") {
    return false;
  }
  const msg = payload as Record<string, unknown>;
  return (
    typeof msg.type === "string" &&
    typeof msg.boardId === "string" &&
    msg.boardId.length > 0
  );
}

export async function handleBoardMessage(
  socket: AuthenticatedSocket,
  rawData: RawData
): Promise<void> {
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawData.toString());
  } catch {
    roomManager.send(socket, {
      type: "error",
      message: "Invalid JSON payload",
    });
    return;
  }

  if (!isValidBaseMessage(parsed)) {
    roomManager.send(socket, {
      type: "error",
      message: "Message must include valid 'type' and 'boardId'",
    });
    return;
  }

  // 1. Join board room (verify org/board access + send rich PresenceUser state)
  if (parsed.type === "join_board") {
    const allowed = await canAccessBoard(socket.userId, parsed.boardId);
    if (!allowed) {
      roomManager.send(socket, {
        type: "error",
        message: "Access denied to this board",
      });
      return;
    }

    const { isFirstConnectionForUser } = roomManager.joinRoom(
      parsed.boardId,
      socket
    );

    roomManager.send(socket, {
      type: "room_state",
      boardId: parsed.boardId,
      users: roomManager.getOnlineUsers(parsed.boardId),
    });

    if (isFirstConnectionForUser) {
      roomManager.broadcast(
        parsed.boardId,
        {
          type: "user_joined",
          boardId: parsed.boardId,
          user: socket.user,
        },
        socket
      );
    }
    return;
  }

  // 2. Leave board room explicitly (e.g., SPA route change)
  if (parsed.type === "leave_board") {
    const { wentOffline } = roomManager.leaveRoom(parsed.boardId, socket);

    if (wentOffline) {
      roomManager.broadcast(
        parsed.boardId,
        {
          type: "user_left",
          boardId: parsed.boardId,
          userId: socket.userId,
        },
        socket
      );
    }
    return;
  }

  // Require room membership for any board collaboration event below
  if (!socket.joinedBoards.has(parsed.boardId)) {
    roomManager.send(socket, {
      type: "error",
      message: "Must join board before sending board events",
    });
    return;
  }

  // 3. Ephemeral event: card currently being dragged
  if (parsed.type === "issue:dragging") {
    const msg = parsed as Extract<
      ClientToServerMessage,
      { type: "issue:dragging" }
    >;
    if (
      typeof msg.issueId !== "string" ||
      !msg.issueId ||
      typeof msg.isDragging !== "boolean"
    ) {
      roomManager.send(socket, {
        type: "error",
        message: "issue:dragging requires string 'issueId' and boolean 'isDragging'",
      });
      return;
    }

    roomManager.broadcast(
      msg.boardId,
      {
        type: "issue:dragging",
        boardId: msg.boardId,
        issueId: msg.issueId,
        isDragging: msg.isDragging,
        user: socket.user,
      },
      socket
    );
    return;
  }

  // 4. Ephemeral event: teammate typing a comment inside an issue
  if (parsed.type === "comment:typing") {
    const msg = parsed as Extract<
      ClientToServerMessage,
      { type: "comment:typing" }
    >;
    if (
      typeof msg.issueId !== "string" ||
      !msg.issueId ||
      typeof msg.isTyping !== "boolean"
    ) {
      roomManager.send(socket, {
        type: "error",
        message: "comment:typing requires string 'issueId' and boolean 'isTyping'",
      });
      return;
    }

    roomManager.broadcast(
      msg.boardId,
      {
        type: "comment:typing",
        boardId: msg.boardId,
        issueId: msg.issueId,
        isTyping: msg.isTyping,
        user: socket.user,
      },
      socket
    );
    return;
  }

  // 5. Block client-initiated DB mutation spoofing or unknown events
  roomManager.send(socket, {
    type: "error",
    message: `Unsupported or server-only event type: ${parsed.type}`,
  });
}
```

---

### CREATE: `apps/websockets/src/internalHandler.ts`

**Why:**
- Handles standard HTTP requests hitting the WebSocket server (`GET /health` and `POST /internal/broadcast`).
- Verifies `x-internal-secret` using constant-time comparison (`crypto.timingSafeEqual`) so external attackers cannot forge internal broadcasts even if they discover the endpoint.
- Routes verified pushes from `apps/backend` to either a **board room** (`board_event`) or a **specific user** (`user_notification`).

```ts
import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { env } from "./config/env";
import { roomManager } from "./roomManager";
import type { BoardMutationEventType, NotificationPayload } from "./types";

const ALLOWED_BOARD_EVENTS = new Set<BoardMutationEventType>([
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
  "comment:updated",
  "comment:deleted",
]);

type InternalBroadcastBody =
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
    };

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function verifyInternalSecret(headerValue: string | string[] | undefined): boolean {
  if (typeof headerValue !== "string" || headerValue.length === 0) {
    return false;
  }

  const provided = Buffer.from(headerValue, "utf8");
  const expected = Buffer.from(env.INTERNAL_WS_SECRET, "utf8");

  if (provided.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(provided, expected);
}

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB safety cap

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new Error("Payload too large");
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString("utf8");
  return JSON.parse(raw);
}

export async function handleInternalHttpRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const urlPath = (req.url || "/").split("?")[0];

  if (req.method === "GET" && urlPath === "/health") {
    sendJson(res, 200, { status: "ok", service: "websockets" });
    return;
  }

  if (req.method !== "POST" || urlPath !== "/internal/broadcast") {
    sendJson(res, 404, { error: "Not found" });
    return;
  }

  if (!verifyInternalSecret(req.headers["x-internal-secret"])) {
    sendJson(res, 401, { error: "Invalid internal secret" });
    return;
  }

  let body: InternalBroadcastBody;
  try {
    body = (await readJsonBody(req)) as InternalBroadcastBody;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid JSON body";
    sendJson(res, 400, { error: message });
    return;
  }

  if (!body || typeof body !== "object") {
    sendJson(res, 400, { error: "Request body must be an object" });
    return;
  }

  // 1. Broadcast verified board mutation to all sockets currently in that board room
  if (body.kind === "board_event") {
    if (
      typeof body.boardId !== "string" ||
      !body.boardId ||
      typeof body.actorUserId !== "string" ||
      !body.actorUserId ||
      !ALLOWED_BOARD_EVENTS.has(body.type)
    ) {
      sendJson(res, 400, { error: "Invalid board_event payload" });
      return;
    }

    roomManager.broadcast(body.boardId, {
      type: body.type,
      boardId: body.boardId,
      userId: body.actorUserId,
      data: body.data,
    });

    sendJson(res, 200, { ok: true });
    return;
  }

  // 2. Push real-time notification directly to all open tabs of a user
  if (body.kind === "user_notification") {
    if (
      typeof body.userId !== "string" ||
      !body.userId ||
      !body.notification ||
      typeof body.notification !== "object"
    ) {
      sendJson(res, 400, { error: "Invalid user_notification payload" });
      return;
    }

    roomManager.sendToUser(body.userId, {
      type: "notification:new",
      notification: body.notification,
    });

    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 400, { error: "Unsupported broadcast kind" });
}
```

---

### EDIT: `apps/websockets/index.ts`

**Why:**
- Combines Node's `createServer` with `WebSocketServer({ noServer: true })` so HTTP (`/internal/broadcast`, `/health`) and WebSockets run cleanly on **one port** (`WS_PORT`, default `3002`).
- Authenticates JWT + loads `PresenceUser` inside the `upgrade` handler *before* upgrading the connection—eliminating race conditions where early WS frames could arrive before `socket.user` finishes loading.
- Registers/unregisters `userSockets` alongside board room cleanup on `close`.

```ts
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { authenticateWsConnection } from "./src/auth";
import { handleBoardMessage } from "./src/boardEvents";
import { env } from "./src/config/env";
import { handleInternalHttpRequest } from "./src/internalHandler";
import { roomManager } from "./src/roomManager";
import type { AuthenticatedSocket, PresenceUser } from "./src/types";

const httpServer = createServer((req, res) => {
  void handleInternalHttpRequest(req, res).catch((err) => {
    console.error("Internal HTTP handler error:", err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Internal server error" }));
    }
  });
});

// noServer: true lets us run async DB lookup on upgrade AND share the port with /internal/broadcast
const wss = new WebSocketServer({ noServer: true });

function setupAuthenticatedSocket(socket: AuthenticatedSocket, user: PresenceUser): void {
  socket.userId = user.id;
  socket.user = user;
  socket.joinedBoards = new Set<string>();
  socket.isAlive = true;

  roomManager.registerUserSocket(socket);

  socket.on("pong", () => {
    socket.isAlive = true;
  });

  socket.on("message", (data) => {
    void handleBoardMessage(socket, data);
  });

  socket.on("close", () => {
    roomManager.unregisterUserSocket(socket);

    const leftRooms = roomManager.leaveAllRooms(socket);
    for (const { boardId, wentOffline } of leftRooms) {
      if (wentOffline) {
        roomManager.broadcast(boardId, {
          type: "user_left",
          boardId,
          userId: socket.userId,
        });
      }
    }
  });

  socket.on("error", (err) => {
    console.error(`WebSocket error for user ${socket.userId}:`, err);
  });
}

httpServer.on("upgrade", (req, rawTcpSocket, head) => {
  void authenticateWsConnection(req)
    .then((user) => {
      if (!user) {
        rawTcpSocket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        rawTcpSocket.destroy();
        return;
      }

      wss.handleUpgrade(req, rawTcpSocket, head, (ws) => {
        setupAuthenticatedSocket(ws as AuthenticatedSocket, user);
      });
    })
    .catch((err) => {
      console.error("WS upgrade error:", err);
      rawTcpSocket.write("HTTP/1.1 500 Internal Server Error\r\n\r\n");
      rawTcpSocket.destroy();
    });
});

// Heartbeat interval every 30s to clean up dropped / zombie connections
const heartbeatInterval = setInterval(() => {
  for (const client of wss.clients) {
    const socket = client as AuthenticatedSocket;

    if (!socket.isAlive) {
      socket.terminate();
      continue;
    }
    socket.isAlive = false;
    socket.ping();
  }
}, 30_000);

wss.on("close", () => {
  clearInterval(heartbeatInterval);
});

httpServer.listen(env.WS_PORT, () => {
  console.log(`FlowBoard WebSocket & Internal Push server running on port ${env.WS_PORT}`);
});
```

---

## 5. Step 2 — Server-Authoritative Push from Backend (`apps/backend`)

### EDIT: `apps/backend/src/config/env.ts`

**Why:** Gives `apps/backend` the URL and shared secret needed to push verified events to `apps/websockets`.

Add these two fields to the `env` object in `apps/backend/src/config/env.ts` (keep all existing fields intact):

```ts
  WS_INTERNAL_URL: process.env.WS_INTERNAL_URL || "http://localhost:3002",
  INTERNAL_WS_SECRET: getRequiredSecret(
    "INTERNAL_WS_SECRET",
    "flowboard_internal_ws_secret_dev_123"
  ),
```

---

### CREATE: `apps/backend/src/lib/realtime.ts`

**Why:**
- Single clean helper for pushing board events (`emitBoardEvent`) and user notifications (`emitUserNotification`) from REST routes to `apps/websockets`.
- **Non-blocking & fault-tolerant:** Uses a 3-second timeout and catches network errors so if the WS server is restarting or offline, REST endpoints (`POST /issue`, `PUT /issue/move`, etc.) still succeed and return HTTP `200`/`201`.

```ts
import { env } from "../config/env";

export type BoardRealtimeEventType =
  | "board:updated"
  | "section:created"
  | "section:updated"
  | "section:reordered"
  | "section:deleted"
  | "issue:created"
  | "issue:updated"
  | "issue:moved"
  | "issue:deleted"
  | "comment:created"
  | "comment:updated"
  | "comment:deleted";

interface EmitBoardEventInput {
  boardId: string;
  actorUserId: string;
  type: BoardRealtimeEventType;
  data: unknown;
}

interface EmitUserNotificationInput {
  userId: string;
  notification: {
    id: string;
    userId: string;
    type: string;
    title: string;
    message: string;
    link: string | null;
    isRead: boolean;
    createdAt: Date;
  };
}

async function postToWsServer(payload: unknown): Promise<void> {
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
    // Log only — never fail a REST mutation because WebSockets is unreachable
    console.error("WS internal push error:", err);
  }
}

export async function emitBoardEvent({
  boardId,
  actorUserId,
  type,
  data,
}: EmitBoardEventInput): Promise<void> {
  await postToWsServer({
    kind: "board_event",
    boardId,
    actorUserId,
    type,
    data,
  });
}

export async function emitUserNotification({
  userId,
  notification,
}: EmitUserNotificationInput): Promise<void> {
  await postToWsServer({
    kind: "user_notification",
    userId,
    notification,
  });
}
```

---

### EDIT: `apps/backend/src/lib/notifications.ts`

**Why:** Every time `notifyUser(...)` saves an in-app notification to Postgres (on issue assignment or new comment), it immediately pushes `notification:new` over WebSockets to the recipient—zero duplicate code in route handlers.

```ts
import { prisma, type NotificationType } from "db";
import { emitUserNotification } from "./realtime";

interface CreateNotificationInput {
  recipientUserId: string;
  actorUserId: string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
}

export async function notifyUser({
  recipientUserId,
  actorUserId,
  type,
  title,
  message,
  link,
}: CreateNotificationInput): Promise<void> {
  if (recipientUserId === actorUserId) {
    return;
  }

  try {
    const notification = await prisma.notification.create({
      data: {
        userId: recipientUserId,
        type,
        title,
        message,
        link,
      },
    });

    // Phase 5: Push real-time notification toast/badge update if recipient is online
    void emitUserNotification({
      userId: recipientUserId,
      notification,
    });
  } catch (err) {
    console.error("Notification creation failed:", err);
  }
}
```

---

### EDIT: `apps/backend/src/routes/board.ts`

**Why:** Broadcasts `board:updated` when a board title is renamed so everyone viewing that board sees the new header live.

1. Import `emitBoardEvent` at the top:
```ts
import { emitBoardEvent } from "../lib/realtime";
```

2. Inside `PUT /board` (right after `prisma.board.update` and before `return res.status(200)...`):
```ts
    void emitBoardEvent({
      boardId: updated.id,
      actorUserId: userId,
      type: "board:updated",
      data: { board: updated },
    });
```

---

### EDIT: `apps/backend/src/routes/section.ts`

**Why:** Broadcasts verified column creates, renames, drag-and-drop column reorders, and column deletions to everyone on that board.

1. Import `emitBoardEvent` at the top:
```ts
import { emitBoardEvent } from "../lib/realtime";
```

2. Add these 4 `void emitBoardEvent(...)` calls right after each Prisma mutation commits:
- **`POST /section`** (after `void logActivity(...)`):
```ts
    void emitBoardEvent({
      boardId,
      actorUserId: userId,
      type: "section:created",
      data: { section },
    });
```
- **`PUT /section`** (after `const updated = await prisma.section.update(...)`):
```ts
    void emitBoardEvent({
      boardId: updated.boardId,
      actorUserId: userId,
      type: "section:updated",
      data: { section: updated },
    });
```
- **`PUT /section/reorder`** (after `const updated = await prisma.section.update(...)`):
```ts
    void emitBoardEvent({
      boardId: updated.boardId,
      actorUserId: userId,
      type: "section:reordered",
      data: { section: updated },
    });
```
- **`DELETE /section`** (after `void logActivity(...)`):
```ts
    void emitBoardEvent({
      boardId: section.boardId,
      actorUserId: userId,
      type: "section:deleted",
      data: { sectionId },
    });
```

---

### EDIT: `apps/backend/src/routes/issue.ts`

**Why:** Broadcasts verified card creates, edits (title, priority, assignee, labels, due date), drag-and-drop moves (`issue:moved`), and deletes (`issue:deleted`).

1. Import `emitBoardEvent` at the top:
```ts
import { emitBoardEvent } from "../lib/realtime";
```

2. Update `deleteIssueHandler` so it captures `issue` from `requireIssueAccess` (giving us `issue.boardId` and `issue.sectionId` before deleting):
```ts
async function deleteIssueHandler(
  userId: string,
  issueId: unknown,
  res: Response
) {
  if (typeof issueId !== "string" || !issueId) {
    throw new AppError(400, "Invalid issueId");
  }

  const { issue } = await requireIssueAccess(userId, issueId);
  await prisma.issue.delete({ where: { id: issueId } });

  void emitBoardEvent({
    boardId: issue.boardId,
    actorUserId: userId,
    type: "issue:deleted",
    data: { issueId, sectionId: issue.sectionId },
  });

  return res.status(200).json({
    message: "Issue deleted successfully",
    issueId,
  });
}
```

3. Add `void emitBoardEvent(...)` to the 3 other issue mutation routes right before `return res.status(...)`:
- **`POST /issue`**:
```ts
  void emitBoardEvent({
    boardId,
    actorUserId: userId,
    type: "issue:created",
    data: { issue },
  });
```
- **`PUT /issue`**:
```ts
  void emitBoardEvent({
    boardId: existing.boardId,
    actorUserId: userId,
    type: "issue:updated",
    data: { issue: updated },
  });
```
- **`PUT /issue/move`**:
```ts
  void emitBoardEvent({
    boardId: existingIssue.boardId,
    actorUserId: userId,
    type: "issue:moved",
    data: {
      issue: movedIssue,
      fromSectionId: existingIssue.sectionId,
      toSectionId,
    },
  });
```

---

### EDIT: `apps/backend/src/routes/comments.ts`

**Why:** Broadcasts new, edited, and deleted comments live into open issue modals.

1. Import `emitBoardEvent` at the top:
```ts
import { emitBoardEvent } from "../lib/realtime";
```

2. Update `deleteCommentHandler` (after `await prisma.comment.delete(...)`):
```ts
    await prisma.comment.delete({ where: { id: commentId } });

    void emitBoardEvent({
      boardId: comment.issue.boardId,
      actorUserId: userId,
      type: "comment:deleted",
      data: { issueId: comment.issueId, commentId },
    });

    return res.status(200).json({ message: "Comment deleted", commentId });
```

3. Add `void emitBoardEvent(...)` to `POST /comment` and `PUT /comment`:
- **`POST /comment`** (right before `return res.status(201)...`):
```ts
  void emitBoardEvent({
    boardId: issue.boardId,
    actorUserId: userId,
    type: "comment:created",
    data: { issueId, comment },
  });
```
- **`PUT /comment`** (right before `return res.status(200)...`):
```ts
    void emitBoardEvent({
      boardId: comment.issue.boardId,
      actorUserId: userId,
      type: "comment:updated",
      data: { issueId: comment.issueId, comment: updated },
    });
```

---

## 6. WebSocket Protocol Cheat Sheet (For Frontend)

When you later wire the frontend (`useBoardSocket.ts` & notification bell), here is the exact Phase 5 contract:

- **Connect:** `new WebSocket("ws://localhost:3002?token=" + accessToken)`
- **Client ➔ Server (allowed messages):**
  - `{ type: "join_board", boardId }`
  - `{ type: "leave_board", boardId }`
  - `{ type: "issue:dragging", boardId, issueId, isDragging }` *(ephemeral)*
  - `{ type: "comment:typing", boardId, issueId, isTyping }` *(ephemeral)*
- **Server ➔ Client (received messages):**
  - **Presence:**
    - `{ type: "room_state", boardId, users: PresenceUser[] }`
    - `{ type: "user_joined", boardId, user: PresenceUser }`
    - `{ type: "user_left", boardId, userId }` *(clear any active drag/typing state for `userId` too!)*
  - **Server-Authoritative Board Mutations:**
    - `{ type: "board:updated" | "section:created" | "section:updated" | "section:reordered" | "section:deleted" | "issue:created" | "issue:updated" | "issue:moved" | "issue:deleted" | "comment:created" | "comment:updated" | "comment:deleted", boardId, userId, data }`
    - *Tip for multi-tab:* `broadcast` sends to all sockets in the room, including `userId` (the actor). Your frontend can ignore redundant toasts when `msg.userId === currentUser.id`, while still keeping other open tabs synced!
  - **Ephemeral Collaboration:**
    - `{ type: "issue:dragging", boardId, issueId, isDragging, user: PresenceUser }`
    - `{ type: "comment:typing", boardId, issueId, isTyping, user: PresenceUser }`
  - **Global Live Notifications:**
    - `{ type: "notification:new", notification }`

---

## 7. Verification Checklist

1. **TypeScript checks (run from repo root):**
   ```powershell
   bunx tsc --noEmit -p apps/websockets/tsconfig.json
   bunx tsc --noEmit -p apps/backend/tsconfig.json
   ```
2. **Start both servers:**
   - Terminal 1 (`apps/backend`): `bun run dev`
   - Terminal 2 (`apps/websockets`): `bun run dev`
3. **Test internal health & auth guard:**
   - `GET http://localhost:3002/health` -> `200 { "status": "ok", "service": "websockets" }`
   - `POST http://localhost:3002/internal/broadcast` without `x-internal-secret` -> `401`
4. **Test rich presence + server-authoritative push:**
   - Connect two WS clients (`ws://localhost:3002?token=<JWT>`) and send `{ "type": "join_board", "boardId": "<BOARD_ID>" }`.
   - Verify `room_state` returns `{ id, email, name, avatarUrl }[]` (not raw IDs).
   - Send `{ "type": "issue:created", "boardId": "<BOARD_ID>", "data": {} }` directly from a WS client -> verify server rejects it with `{ "type": "error", ... }`.
   - Call `POST http://localhost:3001/issue` via REST -> verify **both** WS clients immediately receive `issue:created` pushed by `apps/backend`!
   - Assign an issue to User B -> verify User B immediately receives `notification:new` over WS.
