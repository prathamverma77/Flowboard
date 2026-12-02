# FlowBoard: WebSockets Architecture & Complete Implementation Guide

> **Purpose of this document:** A complete architectural blueprint **and per-file TypeScript implementation** for upgrading `apps/websockets` from its presence prototype into FlowBoard's production real-time engine. Frontend client hooks/UI are intentionally excluded from the code sections below and will be covered when building `apps/frontend`.

---

## Table of Contents
1. [Why FlowBoard Needs WebSockets](#1-why-flowboard-needs-websockets-product-goals)
2. [Current State vs. Target State](#2-current-state-vs-target-state)
3. [High-Level Architecture & Sync Strategy](#3-high-level-architecture--sync-strategy)
4. [Planned File Structure & Impact Breakdown](#4-planned-file-structure--impact-breakdown)
5. [Complete Per-File WebSockets Implementation](#5-complete-per-file-websockets-implementation)
   - [File 1: `apps/websockets/package.json`](#file-1-appswebsocketspackagejson)
   - [File 2: `apps/websockets/src/types.ts`](#file-2-appswebsocketssrctypests)
   - [File 3: `apps/websockets/src/auth.ts`](#file-3-appswebsocketssrcauthts)
   - [File 4: `apps/websockets/src/roomManager.ts`](#file-4-appswebsocketssrcroommanagerts)
   - [File 5: `apps/websockets/src/handlers/boardEvents.ts`](#file-5-appswebsocketssrchandlersboardeventsts)
   - [File 6: `apps/websockets/src/index.ts`](#file-6-appswebsocketssrcindexts)
6. [Edge Cases, Security & Rollout Checklist](#6-edge-cases-security--rollout-checklist)

---

## 1. Why FlowBoard Needs WebSockets (Product Goals)

HTTP/REST (`apps/backend`) handles **persistence** (saving users, boards, columns, and cards into PostgreSQL). However, REST is request-response only: if User A moves an issue card from *To Do* to *Done*, User B looking at the same board won't see it unless they refresh the page.

WebSockets (`apps/websockets`, running on port `3002`) solve this by maintaining a **persistent, bidirectional connection** per active board session to deliver:

1. **Live Board Presence:** Seeing indicators of teammates currently viewing the same board in real time.
2. **Instant Kanban Synchronization:** Seeing newly created, edited, deleted, or dragged-and-dropped cards and columns appear immediately on every teammate's screen.
3. **Live Issue Collaboration:** Seeing new, edited, or deleted comments inside an open issue modal without polling the server.
4. **Conflict-Safe UX:** Reducing stale-state edits when multiple team members work on the same board concurrently.

---

## 2. Current State vs. Target State

| Area | Current State (`apps/websockets/index.ts`) | Target State (`apps/websockets/src/*`) |
| :--- | :--- | :--- |
| **User Identity** | Assigns `Math.random()` as `userId` on every join. | Verifies the user's **JWT** (from `/signin`) and binds the real `userId` (and `email` if needed) from the token. |
| **Access Control** | Anyone can join any `boardId` room with no checks. | Verifies via `db` (`Board` + `Membership`) that the user belongs to the board's organization before joining the room. |
| **Supported Events** | Only `join`, `initial_state`, and `leave`. | Authenticated room lifecycle + live board mutation relays (`board:*`, `section:*`, `issue:*`, `comment:*`). |
| **Multi-Tab Support** | Every tab gets a separate random ID. | Tracks connections per `WebSocket` while deduplicating online presence by real `userId`. Closing 1 of 2 open tabs does not mark the user offline. |
| **Memory Cleanup** | Empty rooms stay in the `ROOMS` object forever. | Automatically deletes empty `boardId` rooms from `Map` when the last socket leaves. |
| **Connection Health** | No handling for dropped Wi-Fi or half-open sockets. | 30-second server heartbeat (`ping`/`pong`) to terminate dead connections cleanly. |

---

## 3. High-Level Architecture & Sync Strategy

```mermaid
flowchart LR
    ClientA["Frontend (User A)"] -->|"1. REST: PUT /issue/move"| Backend["REST API :3001"]
    Backend -->|"2. Save to DB"| DB[("PostgreSQL (Neon)")]
    Backend -->|"3. Return updated Issue"| ClientA
    ClientA -->|"4a. Phase 1: Emit WS event"| WS["WebSocket Server :3002"]
    Backend -.->|"4b. Phase 2 (Future): Backend push / Redis"| WS
    WS -->|"5. Broadcast to Room (excl. sender)"| ClientB["Frontend (User B)"]
```

### Why Phase 1 (Client-Triggered Broadcast) First?
1. User A drags a card ➔ Frontend calls `PUT /issue/move` on `apps/backend` (`:3001`) to persist in PostgreSQL.
2. On success, Frontend sends `{ type: "issue:moved", boardId, data: issue }` over WebSocket (`:3002`).
3. `apps/websockets` verifies that User A actually joined `boardId` (checked via DB membership on join) and broadcasts the event to all other sockets in that room.
- **Impact on `apps/backend`:** **Zero changes required** to your existing REST routes.
- **Upgrade path (Phase 2):** Later, if you want server-authoritative broadcasts (so clients can't spoof WS events), `apps/backend` can publish directly to `apps/websockets` via Redis Pub/Sub or an internal HTTP endpoint.

---

## 4. Planned File Structure & Impact Breakdown

```text
apps/websockets/
├── package.json                 # Adds db, jsonwebtoken, types, and clean dev/start scripts
├── tsconfig.json                # Existing strict TS config (verbatimModuleSyntax + noUncheckedIndexedAccess)
└── src/
    ├── index.ts                 # WS server bootstrap, upgrade auth, heartbeat loop, socket lifecycle
    ├── types.ts                 # Shared WS message unions, AuthenticatedSocket interface
    ├── auth.ts                  # JWT verification + Prisma board/org membership authorization
    ├── roomManager.ts           # Room Map registry, multi-tab presence deduplication, room broadcast
    └── handlers/
        └── boardEvents.ts       # Validates incoming messages and routes join/leave/board mutation events
```

### What each file does & impacts:
- **`package.json`**: Links `"db": "*"` from your monorepo and installs `jsonwebtoken` so WS can share auth and DB access with `apps/backend`. Updates entrypoint to `src/index.ts` and removes the accidental `"add": "^2.0.9"` dependency.
- **`src/types.ts`**: Enforces strict TypeScript contracts for every event type (`join_board`, `issue:moved`, etc.) so malformed payloads are caught at compile time.
- **`src/auth.ts`**: Ensures `JWT_SECRET` matches `apps/backend` and queries `prisma.board` + `prisma.membership` to prevent unauthorized users from joining private team boards.
- **`src/roomManager.ts`**: Isolates all in-memory state (`Map<string, Set<AuthenticatedSocket>>`) so rooms never leak memory and multi-tab users don't duplicate in the presence list.
- **`src/handlers/boardEvents.ts`**: Keeps event routing clean and verifies `socket.joinedBoards.has(boardId)` before relaying any board update.
- **`src/index.ts`**: Minimal server entrypoint handling connections, JSON parsing safety, errors, disconnects, and `ping`/`pong` cleanup.

---

## 5. Complete Per-File WebSockets Implementation

> [!IMPORTANT]
> **TypeScript compatibility:** All code below is written to pass `apps/websockets/tsconfig.json` cleanly (`strict: true`, `verbatimModuleSyntax: true`, `noUncheckedIndexedAccess: true`).
>
> **Packages to install inside `apps/websockets` before running:**
> ```bash
> cd apps/websockets
> bun remove add
> bun add db jsonwebtoken
> bun add -d @types/jsonwebtoken
> ```

---

### File 1: `apps/websockets/package.json`

**Why:** Configures the entrypoint to `src/index.ts`, adds `"dev"` and `"start"` scripts for Turborepo, links the workspace `"db"` package, and adds `jsonwebtoken`.

```json
{
  "name": "websockets",
  "module": "src/index.ts",
  "type": "module",
  "private": true,
  "scripts": {
    "dev": "bun --watch src/index.ts",
    "start": "bun run src/index.ts",
    "check-types": "tsc --noEmit"
  },
  "dependencies": {
    "db": "*",
    "jsonwebtoken": "^9.0.2",
    "ws": "^8.21.3"
  },
  "devDependencies": {
    "@types/bun": "latest",
    "@types/jsonwebtoken": "^9.0.8",
    "@types/ws": "^8.18.1",
    "bun": "^1.4.2"
  },
  "peerDependencies": {
    "typescript": "^7"
  }
}
```

---

### File 2: `apps/websockets/src/types.ts`

**Why:** Centralizes all message schemas and extends the `ws` `WebSocket` type with authenticated session metadata (`userId`, `joinedBoards`, `isAlive`).

```typescript
import type { WebSocket } from "ws";

export interface AuthenticatedSocket extends WebSocket {
  userId: string;
  joinedBoards: Set<string>;
  isAlive: boolean;
}

export type BoardMutationEventType =
  | "board:updated"
  | "section:created"
  | "section:updated"
  | "section:deleted"
  | "issue:created"
  | "issue:updated"
  | "issue:moved"
  | "issue:deleted"
  | "comment:created"
  | "comment:updated"
  | "comment:deleted";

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
      type: BoardMutationEventType;
      boardId: string;
      data: unknown;
    };

export type ServerToClientMessage =
  | {
      type: "room_state";
      boardId: string;
      users: string[];
    }
  | {
      type: "user_joined";
      boardId: string;
      userId: string;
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
      type: "error";
      message: string;
    };
```

---

### File 3: `apps/websockets/src/auth.ts`

**Why:** Keeps JWT decoding and Prisma board-membership checks cleanly separated from WebSocket transport and room state.

- **`verifyWsToken(requestUrl)`**: Extracts `?token=<jwt>` from the WebSocket connection URL and verifies it with the exact same `JWT_SECRET` used in `apps/backend`.
- **`canAccessBoard(userId, boardId)`**: Looks up the board's `orgId` and checks `prisma.membership` so a logged-in user cannot subscribe to another organization's private board.

```typescript
import type { IncomingMessage } from "node:http";
import jwt from "jsonwebtoken";
import { prisma } from "db";

// Must match JWT_SECRET in apps/backend
const JWT_SECRET = process.env.JWT_SECRET || "flowboard_jwt_secret_dev_123";

export function verifyWsToken(req: IncomingMessage): string | null {
  try {
    const requestUrl = req.url || "/";
    const url = new URL(requestUrl, "http://localhost");
    const token = url.searchParams.get("token");

    if (!token) {
      return null;
    }

    const decoded = jwt.verify(token, JWT_SECRET) as { userId?: string };
    return typeof decoded.userId === "string" ? decoded.userId : null;
  } catch {
    return null;
  }
}

export async function canAccessBoard(userId: string, boardId: string): Promise<boolean> {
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

### File 4: `apps/websockets/src/roomManager.ts`

**Why:** Encapsulates all room state (`Map<string, Set<AuthenticatedSocket>>`) so joining, leaving, multi-tab presence deduplication, empty room garbage collection, and broadcasting happen safely in one place.

```typescript
import { WebSocket } from "ws";
import type { AuthenticatedSocket, ServerToClientMessage } from "./types.ts";

class RoomManager {
  // boardId -> Set of connected sockets viewing that board
  private rooms = new Map<string, Set<AuthenticatedSocket>>();

  /**
   * Adds a socket to a board room.
   * Returns `isFirstConnectionForUser` = true only if this user wasn't already
   * present in the room (e.g. from another browser tab).
   */
  joinRoom(boardId: string, socket: AuthenticatedSocket): { isFirstConnectionForUser: boolean } {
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
  leaveRoom(boardId: string, socket: AuthenticatedSocket): { wentOffline: boolean } {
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

  /**
   * Removes a disconnecting socket from every board room it had joined.
   */
  leaveAllRooms(socket: AuthenticatedSocket): Array<{ boardId: string; wentOffline: boolean }> {
    const results: Array<{ boardId: string; wentOffline: boolean }> = [];
    const boardsToLeave = Array.from(socket.joinedBoards);

    for (const boardId of boardsToLeave) {
      const { wentOffline } = this.leaveRoom(boardId, socket);
      results.push({ boardId, wentOffline });
    }

    return results;
  }

  /**
   * Returns deduplicated list of online userIds currently in a board room.
   */
  getOnlineUsers(boardId: string): string[] {
    const room = this.rooms.get(boardId);
    if (!room) return [];

    const uniqueUserIds = new Set<string>();
    for (const client of room) {
      uniqueUserIds.add(client.userId);
    }

    return Array.from(uniqueUserIds);
  }

  /**
   * Sends a typed message to a single socket safely.
   */
  send(socket: AuthenticatedSocket, message: ServerToClientMessage): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }

  /**
   * Broadcasts a typed message to everyone in a board room (optionally excluding sender).
   */
  broadcast(
    boardId: string,
    message: ServerToClientMessage,
    excludeSocket?: AuthenticatedSocket
  ): void {
    const room = this.rooms.get(boardId);
    if (!room) return;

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

### File 5: `apps/websockets/src/handlers/boardEvents.ts`

**Why:** Parses and validates every incoming client message, checks board authorization on `join_board`, enforces that mutation relays only come from sockets already inside that board room, and handles malformed JSON gracefully without crashing the server.

```typescript
import type { RawData } from "ws";
import { canAccessBoard } from "../auth.ts";
import { roomManager } from "../roomManager.ts";
import type {
  AuthenticatedSocket,
  BoardMutationEventType,
  ClientToServerMessage,
} from "../types.ts";

const MUTATION_EVENTS = new Set<BoardMutationEventType>([
  "board:updated",
  "section:created",
  "section:updated",
  "section:deleted",
  "issue:created",
  "issue:updated",
  "issue:moved",
  "issue:deleted",
  "comment:created",
  "comment:updated",
  "comment:deleted",
]);

function isValidMessage(payload: unknown): payload is ClientToServerMessage {
  if (!payload || typeof payload !== "object") return false;
  const msg = payload as Record<string, unknown>;
  return typeof msg.type === "string" && typeof msg.boardId === "string" && msg.boardId.length > 0;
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

  if (!isValidMessage(parsed)) {
    roomManager.send(socket, {
      type: "error",
      message: "Message must include valid 'type' and 'boardId'",
    });
    return;
  }

  // 1. Join Board Room
  if (parsed.type === "join_board") {
    const allowed = await canAccessBoard(socket.userId, parsed.boardId);
    if (!allowed) {
      roomManager.send(socket, {
        type: "error",
        message: "Access denied to this board",
      });
      return;
    }

    const { isFirstConnectionForUser } = roomManager.joinRoom(parsed.boardId, socket);

    // Send full online user list to the joining socket
    roomManager.send(socket, {
      type: "room_state",
      boardId: parsed.boardId,
      users: roomManager.getOnlineUsers(parsed.boardId),
    });

    // Notify other peers only if this user wasn't already online in another tab
    if (isFirstConnectionForUser) {
      roomManager.broadcast(
        parsed.boardId,
        {
          type: "user_joined",
          boardId: parsed.boardId,
          userId: socket.userId,
        },
        socket
      );
    }
    return;
  }

  // 2. Leave Board Room explicitly (e.g. route navigation in SPA)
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

  // 3. Relay Kanban Mutations (sections, issues, comments, board updates)
  if (MUTATION_EVENTS.has(parsed.type)) {
    // Prevent emitting events to a board the socket hasn't joined/authorized
    if (!socket.joinedBoards.has(parsed.boardId)) {
      roomManager.send(socket, {
        type: "error",
        message: "Must join board before broadcasting events",
      });
      return;
    }

    // Broadcast to every other client in the room (excluding sender)
    roomManager.broadcast(
      parsed.boardId,
      {
        type: parsed.type,
        boardId: parsed.boardId,
        userId: socket.userId,
        data: parsed.data,
      },
      socket
    );
    return;
  }

  roomManager.send(socket, {
    type: "error",
    message: `Unsupported event type: ${String((parsed as { type?: unknown }).type)}`,
  });
}
```

---

### File 6: `apps/websockets/src/index.ts`

**Why:** Clean server entrypoint that authenticates connections on handshake, wires up message/close/error listeners, and runs a 30-second heartbeat to terminate dead sockets cleanly.

```typescript
import { WebSocketServer } from "ws";
import { verifyWsToken } from "./auth.ts";
import { handleBoardMessage } from "./handlers/boardEvents.ts";
import { roomManager } from "./roomManager.ts";
import type { AuthenticatedSocket } from "./types.ts";

const PORT = Number(process.env.WS_PORT) || 3002;
const server = new WebSocketServer({ port: PORT });

server.on("connection", (rawSocket, req) => {
  const userId = verifyWsToken(req);

  if (!userId) {
    rawSocket.close(4001, "Unauthorized: Missing or invalid JWT token");
    return;
  }

  const socket = rawSocket as AuthenticatedSocket;
  socket.userId = userId;
  socket.joinedBoards = new Set<string>();
  socket.isAlive = true;

  socket.on("pong", () => {
    socket.isAlive = true;
  });

  socket.on("message", (data) => {
    void handleBoardMessage(socket, data);
  });

  socket.on("close", () => {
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
});

// Heartbeat interval every 30s to clean up dropped / zombie connections
const heartbeatInterval = setInterval(() => {
  for (const client of server.clients) {
    const socket = client as AuthenticatedSocket;
    if (!socket.isAlive) {
      socket.terminate();
      continue;
    }
    socket.isAlive = false;
    socket.ping();
  }
}, 30_000);

server.on("close", () => {
  clearInterval(heartbeatInterval);
});

console.log(`FlowBoard WebSocket server started on port ${PORT}`);
```

---

## 6. Edge Cases, Security & Rollout Checklist

1. **Same `JWT_SECRET` across Backend & WebSockets:**
   - Both `apps/backend` and `apps/websockets` must use the exact same `JWT_SECRET` environment variable (and fallback in dev) so tokens generated by `POST /signin` validate properly on `ws://localhost:3002?token=...`.
2. **Database Env Loading for `db`:**
   - Ensure `DATABASE_URL` is available when `apps/websockets` starts (Bun automatically loads `.env` in the working directory, or you can import `"dotenv/config"` / pass `--env-file=../../packages/db/.env`).
3. **Old `apps/websockets/index.ts` Removal:**
   - Once you move to `apps/websockets/src/index.ts` and update `apps/websockets/package.json`, delete the old root `apps/websockets/index.ts` so there is only one entrypoint.
4. **Future Phase 2 Upgrade (Server-Triggered Broadcasts):**
   - If you later move from client-emitted broadcasts to backend-emitted broadcasts, add an internal HTTP/Redis subscriber inside `apps/websockets/src/index.ts` that calls `roomManager.broadcast(...)` whenever `apps/backend` commits a DB change.
