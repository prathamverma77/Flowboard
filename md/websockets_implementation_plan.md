# FlowBoard: WebSockets Architecture & Implementation Plan

> **Purpose of this document:** A complete architectural blueprint for upgrading `apps/websockets` from its current presence prototype into FlowBoard's production real-time engine. It explains **what** WebSockets will power, **which files** will be created or modified, **why** each piece exists, and **what parts of the monorepo** it impacts—without jumping into code yet.

---

## 1. Why FlowBoard Needs WebSockets (Product Goals)

HTTP/REST (`apps/backend`) handles **persistence** (saving users, boards, columns, and cards into PostgreSQL). However, REST is request-response only: if User A moves an issue card from *To Do* to *Done*, User B looking at the same board won't see it unless they refresh the page.

WebSockets (`apps/websockets`, running on port `3002`) solve this by maintaining a **persistent, bidirectional connection** per active board session to deliver:

1. **Live Board Presence:** Seeing avatars/indicators of teammates currently viewing the same board in real time.
2. **Instant Kanban Synchronization:** Seeing newly created, edited, deleted, or dragged-and-dropped cards and columns appear immediately on every teammate's screen.
3. **Live Issue Collaboration:** Seeing new or edited comments inside an open issue modal without polling the server.
4. **Optimistic + Conflict-Safe UX:** Preventing teammates from editing stale cards or overwriting each other's column changes unknowingly.

---

## 2. Current State vs. Target State

| Area | Current State | Target State |
| :--- | :--- | :--- |
| **User Identity** | Assigns a random float (`Math.random()`) as `userId` on every join. | Verifies the user's **JWT** (from `/signin`) and binds the real `userId` (and `email`) from PostgreSQL. |
| **Access Control** | Anyone can join any `boardId` room with no checks. | Verifies via `db` (`Membership` + `Board`) that the user actually belongs to the board's organization before joining the room. |
| **Supported Events** | Only `join`, `initial_state`, and `leave`. | Presence events + live board mutation events (`section:*`, `issue:*`, `comment:*`). |
| **Multi-Tab Support** | Every tab gets a separate random ID, and closing disconnects unpredictably. | Tracks connections by `socket` while grouping presence by real `userId` so one user with two tabs doesn't appear twice (or disappear when closing only one tab). |
| **Memory Cleanup** | Empty rooms stay in the `ROOMS` dictionary forever. | Deletes empty `boardId` rooms from memory when the last user leaves. |
| **Connection Health** | No handling for dropped Wi-Fi or dead sockets. | Heartbeat (`ping`/`pong`) cleanup on server + automatic exponential-backoff reconnect on frontend. |

---

## 3. High-Level Architecture & Sync Strategy

There are two ways the REST API, WebSocket server, and Frontend can coordinate updates. Understanding this shapes which files are touched.

```mermaid
flowchart LR
    ClientA["Frontend (User A)"] -->|"1. REST: PUT /issue/move"| Backend["REST API :3001"]
    Backend -->|"2. Save to DB"| DB[("PostgreSQL (Neon)")]
    Backend -->|"3. Return updated Issue"| ClientA
    ClientA -->|"4a. Option A: Emit WS event"| WS["WebSocket Server :3002"]
    Backend -.->|"4b. Option B: Notify WS / PubSub"| WS
    WS -->|"5. Broadcast to ROOMS[boardId]"| ClientB["Frontend (User B)"]
```

### Strategy Comparison

- **Phase 1 — Client-Triggered Broadcast (Recommended Starting Point):**
  1. User A performs an action (e.g., moves a card).
  2. Frontend calls the REST endpoint on `apps/backend` (`:3001`), which validates and writes to Postgres, then returns the saved record.
  3. On a `200`/`201` response, Frontend emits a WebSocket message to `apps/websockets` (`:3002`) containing the event type and payload.
  4. The WebSocket server broadcasts that event to all *other* sockets in the same `boardId` room.
  - **Impact on existing REST routes:** **Zero changes required** to `auth.ts`, `organization.ts`, `board.ts`, `section.ts`, `issue.ts`, or `comment.ts`.

- **Phase 2 — Server-Triggered Broadcast (Production Hardening Upgrade):**
  1. Instead of trusting clients to report changes, `apps/backend` emits an internal event (either via an authenticated internal HTTP webhook to `apps/websockets` or a shared Redis Pub/Sub channel) right after Prisma saves the change.
  2. **Why upgrade later:** Prevents a malicious user from sending fake WebSocket broadcasts without actually modifying the database, and allows multiple backend/WS instances to scale horizontally.
  - **Impact on existing REST routes:** Minimal — only adding a single notifier helper call right before sending the `res.json(...)` response in mutation routes.

---

## 4. Planned File Structure & Impact Breakdown

Below is every file that will be created or updated during the WebSocket implementation, **why** each file exists, **what it does**, and **what it impacts**.

### A. WebSocket App (`apps/websockets/`)

Currently everything lives in a single `index.ts` file. Splitting it cleanly keeps connection logic, auth, rooms, and event handlers easy to maintain as features grow.

1. **`apps/websockets/package.json`** *(Modify)*
   - **What it does:** Declares workspace dependencies (`db`, `jsonwebtoken`, `@types/jsonwebtoken`, `dotenv`) and standardizes the `"dev"` script so Turborepo (`bun run dev`) runs it alongside the backend and frontend.
   - **Why:** Currently `apps/websockets` is isolated from `packages/db` and cannot verify JWTs or check board permissions.
   - **Impact:** Enables database access and JWT verification inside the WS service; impacts root `turbo dev` execution.

2. **`apps/websockets/src/index.ts`** *(Refactor from root `index.ts`)*
   - **What it does:** Bootstraps the `WebSocketServer` (port `3002`), handles incoming connection lifecycles (`connection`, `message`, `close`, `error`), runs periodic dead-socket cleanup (heartbeat), and delegates messages to the router/handlers.
   - **Why:** Separates server startup and socket transport lifecycle from business rules.
   - **Impact:** Entry point changes in `apps/websockets/package.json` (`"module"` / scripts) to point to `src/index.ts` (matching `apps/backend/src/index.ts`).

3. **`apps/websockets/src/auth.ts`** *(New File)*
   - **What it does:** Extracts the JWT from the initial connection handshake (query parameter or first `auth`/`join` payload), verifies it using the shared `JWT_SECRET`, and attaches the authenticated `userId` to the socket session. Also checks via `prisma` whether the user is a member of the requested `boardId`'s organization.
   - **Why:** Keeps security and database authorization isolated from room broadcasting logic.
   - **Impact:** Replaces anonymous `Math.random()` IDs; requires the frontend to pass the JWT when connecting and ensures `JWT_SECRET` matches between `apps/backend` and `apps/websockets`.

4. **`apps/websockets/src/roomManager.ts`** *(New File)*
   - **What it does:** Manages the in-memory registry of active board rooms (`boardId` ➔ connected clients), handles joining a room, switching rooms (if a user navigates from Board A to Board B on the same socket), leaving/disconnecting, deduplicating presence per `userId`, and deleting empty rooms.
   - **Why:** Encapsulating room state prevents memory leaks, duplicate broadcast bugs, and scattered `ROOMS[boardId]` mutations across multiple handlers.
   - **Impact:** Directly controls who receives broadcasts (`broadcastToBoard` excluding sender vs including sender) and what the `initial_state` presence list looks like.

5. **`apps/websockets/src/handlers/boardEvents.ts`** *(New File)*
   - **What it does:** Validates incoming message shapes (`type`, `boardId`, `data`) and routes board-level events (`join_board`, `leave_board`, `section:*`, `issue:*`, `comment:*`) to the appropriate room broadcast.
   - **Why:** Prevents `index.ts` from turning into a massive `if/else` chain as new real-time features (like live cursors, typing indicators, or drag previews) are added.
   - **Impact:** Defines the exact event protocol between `apps/websockets` and `apps/frontend`.

6. **`apps/websockets/src/types.ts`** *(New File — or moved to a shared `packages/types` later)*
   - **What it does:** Defines the TypeScript interfaces/unions for all Client-to-Server and Server-to-Client WebSocket messages.
   - **Why:** Guarantees both `apps/websockets` and `apps/frontend` agree on event names and payload fields at compile time.
   - **Impact:** Eliminates mismatched property bugs (like the earlier `userId` vs `id` bug).

---

### B. Backend App (`apps/backend/`)

1. **In Phase 1 (Client-Triggered Broadcast):**
   - **What changes:** **Nothing** in your route files (`auth.ts`, `organization.ts`, `board.ts`, `section.ts`, `issue.ts`, `comment.ts`).
   - **Requirement to keep in mind:** Ensure `JWT_SECRET` is configured identically in environment variables for both `apps/backend` and `apps/websockets`, and keep returning the full created/updated DB object from REST mutations.

2. **In Phase 2 (Server-Triggered Broadcast — Future Upgrade):**
   - **`apps/backend/src/services/realtime.ts`** *(Future New File)*: A small publisher helper that notifies `apps/websockets` (via internal HTTP endpoint or Redis Pub/Sub) whenever a board, section, issue, or comment changes.
   - **Impact:** Adds a single non-blocking notification call inside `section.ts`, `issue.ts`, and `comment.ts` after Prisma commits, plus an internal listener endpoint on `apps/websockets` (if using HTTP push instead of Redis).

---

### C. Frontend App (`apps/frontend/`)

Right now `apps/frontend/src/App.tsx` is a standalone WebSocket test UI. When building the real application:

1. **`apps/frontend/src/hooks/useBoardSocket.ts`** *(New File)*
   - **What it does:** A reusable React hook that opens the WebSocket connection with the logged-in user's JWT, sends `join_board` when entering a board page, sends `leave_board` / closes cleanly when navigating away, automatically reconnects if the connection drops, and exposes `activeUsers` + `sendEvent`.
   - **Why:** React components should focus on rendering the Kanban board, not managing raw `WebSocket` refs, `JSON.parse`, or reconnection timers.
   - **Impact:** Replaces the inline `useEffect`/`useRef` WebSocket logic currently inside `apps/frontend/src/App.tsx`.

2. **Board State & Store (`apps/frontend/src/context/` or Zustand store)** *(New File)*
   - **What it does:** Holds the active board's `sections`, `issues`, `comments`, and `activeUsers`, and applies incoming WebSocket patches cleanly (e.g., inserting a new card, moving a card between section arrays, updating a title, removing a deleted item).
   - **Why:** Merging live WS events into React state requires idempotent updates (so if the sender already updated state optimistically from the REST response, receiving or ignoring the WS event doesn't create duplicate cards).
   - **Impact:** Powers instant UI updates across all components on the board page without re-fetching `GET /boards` on every change.

---

### D. Optional Shared Package (`packages/ws-types` or `packages/common`)

- **What it does:** Holds shared TypeScript types and event constants (`WS_EVENTS`) imported by both `apps/websockets` and `apps/frontend` (and `apps/backend` in Phase 2).
- **Why:** In a Turborepo monorepo, sharing the event contract prevents typos like `"issue_move"` vs `"issue:moved"` between frontend and server.
- **Impact:** Minor update to root workspace imports if added; optional for initial rollout if kept mirrored cleanly.

---

## 5. Planned Event & Message Contract

Every WebSocket message will follow a consistent envelope: `{ type, boardId, data }`.

### Presence & Room Lifecycle
| Direction | Event Type | Trigger | Effect / Impact |
| :--- | :--- | :--- | :--- |
| Client ➔ Server | `join_board` | User opens a board page | Server verifies JWT & org membership, adds socket to room, replies with `room_state` to sender, broadcasts `user_joined` to others. |
| Client ➔ Server | `leave_board` | User navigates away from board | Removes socket from room; broadcasts `user_left` if user has no other open tabs on that board. |
| Server ➔ Client | `room_state` | Immediately after `join_board` | Sends list of currently online users in that board to the newly joined client. |
| Server ➔ Client | `user_joined` / `user_left` | Peer joins or disconnects | Updates the online teammates avatar bar on everyone else's screen. |

### Kanban Board Synchronization
| Event Type | Triggered After REST Call | What Receivers Do in UI |
| :--- | :--- | :--- |
| `board:updated` | `PUT /board` | Updates board title in header. |
| `section:created` | `POST /section` | Appends new empty column to the board. |
| `section:updated` | `PUT /section` | Updates column title in place. |
| `section:deleted` | `DELETE /section` | Removes column and its cards from board state. |
| `issue:created` | `POST /issue` | Inserts new card into the matching `sectionId` column. |
| `issue:updated` | `PUT /issue` | Updates card title/description in place (and open modal). |
| `issue:moved` | `PUT /issue/move` | Moves card from old section array to `toSectionId` array immediately. |
| `issue:deleted` | `DELETE /issue/:issueId` | Removes card from its column (and closes/warns if modal open). |
| `comment:created` / `updated` / `deleted` | `/comment` routes | Live-updates the comments feed if a user has that issue modal open. |

---

## 6. Key Edge Cases & Architectural Decisions

1. **Sender Exclusion vs. Echo:**
   - When User A creates or moves a card, User A's frontend already gets the authoritative result from the REST API response. Therefore, the WS server should **broadcast to everyone in `ROOMS[boardId]` EXCEPT the sender's socket** to avoid duplicate cards or UI flicker.
2. **Multi-Tab Presence:**
   - If User A opens the same board in two browser tabs, both sockets belong to the same `userId`. The `roomManager` should still broadcast data mutations to **all** sockets (so both of User A's tabs stay in sync), while calculating the **online presence list** by unique `userId`s.
3. **Authorization on Room Join:**
   - Checking JWT alone only proves *who* the user is, not *whether* they belong to the board. On `join_board`, querying Prisma to confirm the user has a `Membership` in the board's `Organization` blocks unauthorized users from eavesdropping on another team's board updates.
4. **Malformed JSON / Unexpected Disconnects:**
   - Every `JSON.parse` on incoming WS data must be wrapped safely so malformed client payloads return a structured `error` event rather than crashing the Node/Bun WebSocket process for all connected users.
5. **Dev Experience (`turbo.json`):**
   - Once `apps/backend`, `apps/websockets`, and `apps/frontend` all have `"dev"` scripts, running `bun run dev` from the monorepo root will start all three services together in one terminal.

---

## 7. Recommended Rollout Phases

1. **Step 1 (Finish Prerequisite):** Complete `section.ts`, `issue.ts`, `comment.ts` (with `Comment` model in Prisma), and wire `apps/backend/src/index.ts`.
2. **Step 2 (WS Foundation):** Refactor `apps/websockets` into `src/` with `auth.ts` (JWT + org membership check), `roomManager.ts`, and `boardEvents.ts` (presence + board mutation relays).
3. **Step 3 (Frontend Integration):** Build the real React frontend (`useBoardSocket` hook + Kanban board state) using **Client-Triggered Broadcasts** so live collaboration works end-to-end immediately.
4. **Step 4 (Hardening — Optional Later):** Move broadcasts from client-triggered to **Server-Triggered (Backend ➔ WS / Redis Pub/Sub)** and add reconnection/optimistic rollback polish.
