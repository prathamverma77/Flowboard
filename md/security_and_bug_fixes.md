# FlowBoard — Bug & Production Readiness Tracker

*(All original Phase 1–5 Backend/WebSocket security fixes and Frontend items #1–9 below have been implemented.)*

This document tracks **Frontend, Backend, and WebSocket bugs / production-readiness gaps**, why each occurs, and how to fix it cleanly.

---

## Summary Table

| # | Layer | Priority | Issue | Affected Area | Status |
|---|---|---|---|---|---|
| 1 | Frontend | **High** | WebSocket reconnect loop on expired 15m JWT + missing backoff | `RealtimeContext.tsx`, `api.ts` | Fixed |
| 2 | Frontend | **High** | `wsError` state is captured but never shown in the UI | `RealtimeContext.tsx`, `BoardPage.tsx` | Fixed |
| 3 | Frontend | **High** | No confirmation before destructive 1-click deletions | `OrganizationPage.tsx`, `BoardsPage.tsx`, `BoardPage.tsx`, `IssueModal.tsx` | Fixed |
| 4 | Frontend | **Medium** | Google Sign-In button silently fails if GSI script loads late | `index.html`, `AuthPage.tsx` | Fixed |
| 5 | Frontend | **Medium** | Double-submit race on create/invite forms | `OrganizationPage.tsx`, `BoardsPage.tsx`, `BoardPage.tsx` | Fixed |
| 6 | Frontend | **Medium** | Stale board/org flash when switching route IDs | `BoardsPage.tsx`, `BoardPage.tsx` | Fixed |
| 7 | Frontend | **Medium** | Missing rename UI for boards & columns (API already exists) | `BoardsPage.tsx`, `BoardPage.tsx` | Fixed |
| 8 | Frontend | **Medium** | No global React `ErrorBoundary` fallback | `main.tsx`, `ErrorBoundary.tsx` | Fixed |
| 9 | Frontend | **Low** | Missing favicon (`404`) + no Spam folder hint on OTP/Invite notices | `index.html`, `public/favicon.svg`, `AuthPage.tsx`, `OrganizationPage.tsx` | Fixed |
| 10 | Frontend | **Low** | Missing `lint` script in frontend package config | `apps/frontend/package.json` | Open |
| 11 | Backend / WS | **High** | Long-lived WS sockets ignore 15m JWT expiry, logout & password reset | `apps/websockets/src/auth.ts`, `apps/websockets/index.ts` | Fixed |
| 12 | Backend | **High** | `POST /accept` invitation acceptance is not atomic (`PENDING` race) | `apps/backend/src/routes/organization.ts` | Fixed |
| 13 | Backend | **Medium** | Concurrent `/refresh` on an expired token throws `P2025` (`404`) instead of `401` | `apps/backend/src/routes/auth.ts` | Fixed |
| 14 | Backend | **Medium** | `PUT /section/reorder` lacks float-saturation rebalance + `.finite()` guard | `apps/backend/src/routes/section.ts`, `apps/backend/src/schemas/index.ts` | Fixed |
| 15 | Backend | **Low** | `GET /comments` and `PUT /comment` omit `avatarUrl` on comment author | `apps/backend/src/routes/comments.ts` | Fixed |
| 16 | Backend / WS | **Low** | Removed org members keep issue `assigneeId` + no `board:deleted` WS push | `apps/backend/src/routes/organization.ts`, `apps/backend/src/routes/board.ts` | Fixed |
| 17 | Backend / WS | **Low** | Abandoned expired `OtpCode` rows accumulate + WS `?token=` logged in URLs | `apps/backend/src/lib/otp.ts`, `apps/websockets/src/auth.ts` | Partial (OTP pruned; WS ticket optional) |

---

## 1. WebSocket Reconnect Loop on Expired 15m JWT & Fixed Retry Delay

- **Affected:** `apps/frontend/src/context/RealtimeContext.tsx`, `apps/frontend/src/lib/api.ts`
- **What goes wrong:**
  1. Access tokens expire after 15 minutes. If a user leaves a board open without making a REST API call, the WebSocket eventually disconnects or tries to reconnect using the **expired** `token` every `2500ms`. Because `RealtimeContext` never calls `POST /refresh`, the socket gets rejected with `401` on every attempt until the user happens to trigger an HTTP call.
  2. Reconnect uses a constant `2500ms` timer forever with no backoff. During a ~50-second Render cold start or temporary outage, every open tab hammers `/health`/WS ~20 times per minute.
- **How to fix it:**
  - Export `refreshAccessToken()` (already deduplicated with `refreshPromise` inside `api.ts`) so `RealtimeContext` can call it before reconnecting when a WebSocket closes abnormally — or trigger a token check if reconnect fails consecutively. If refresh fails, `clearStoredSession()` cleanly logs the user out instead of looping forever.
  - Replace the fixed `2500ms` delay with **exponential backoff + cap** (e.g., `2.5s → 5s → 10s → 20s → max 30s`), resetting the delay back to `0` on `ws.onopen`.

---

## 2. Silent `wsError` State Never Displayed to Users

- **Affected:** `apps/frontend/src/context/RealtimeContext.tsx`, `apps/frontend/src/pages/BoardPage.tsx`
- **What goes wrong:**
  - `RealtimeContext` stores server error frames into `wsError` (such as `"Your access to this workspace was revoked"` when kicked from an org, or `"Access denied to this board"`), and exposes `wsError` via `useRealtime()`.
  - However, **no page or component reads or renders `wsError`**, so a removed user gets disconnected silently with no explanation.
- **How to fix it:**
  - Read `wsError` in `BoardPage.tsx` (or a shared banner in `Navbar.tsx`) and display a clear dismissible warning/error banner when `wsError` is non-null. Clear `wsError` once the socket successfully connects or joins a valid board.

---

## 3. Destructive 1-Click Deletes Without Confirmation

- **Affected:** `OrganizationPage.tsx` (`Delete Organization`), `BoardsPage.tsx` (`Delete Board`), `BoardPage.tsx` (`Delete Column`), `IssueModal.tsx` (`Delete Issue`)
- **What goes wrong:**
  - Clicking the Trash icon on an organization, board, column, or issue immediately fires the `DELETE` API request with zero confirmation. A single misclick can wipe an entire organization or Kanban board (along with its columns, issues, and comments).
- **How to fix it:**
  - Require explicit user confirmation before executing any destructive `DELETE` call — either via a clean reusable confirmation modal component (`ConfirmDialog`) or inline two-step confirmation (`"Delete?"` / `"Confirm"`), clearly stating what will be permanently deleted.

---

## 4. Google Sign-In Script Load Race (`async defer`)

- **Affected:** `apps/frontend/index.html`, `apps/frontend/src/pages/AuthPage.tsx`
- **What goes wrong:**
  - `index.html` loads `https://accounts.google.com/gsi/client` with `async defer`.
  - In `AuthPage.tsx`, the Google Sign-In `useEffect` checks `if (!window.google?.accounts?.id) return;` once when `step` is `"signin"` or `"signup"`. On slower networks where the React app renders before Google's script finishes downloading, the `useEffect` exits early and never runs again — leaving **"Continue with Google"** completely invisible until a manual refresh.
- **How to fix it:**
  - If `window.google?.accounts?.id` is not ready yet on mount, either attach a short polling interval (cleared immediately once `window.google.accounts.id` initializes or on unmount) or listen for the `<script>` `load` event so the Google button renders reliably on any connection speed.

---

## 5. Double-Submit Race on Quick-Create & Invite Forms

- **Affected:** `OrganizationPage.tsx` (`Create Workspace`, `Invite`), `BoardsPage.tsx` (`New Board`, `Add Label`), `BoardPage.tsx` (`Add Column`, `Add issue`)
- **What goes wrong:**
  - Unlike `AuthPage.tsx` and `IssueModal.tsx` (which disable buttons while `loading`/`saving`), the inline creation and invite forms don't track an in-flight submitting state. Clicking twice (or pressing Enter repeatedly during a slow Render wake-up) sends duplicate `POST` requests, creating duplicate workspaces, boards, columns, or issues.
- **How to fix it:**
  - Track a submitting boolean (or per-column submitting key for `Add issue`) on each form, disable the submit button while the request is in flight, and reset it in `finally`.

---

## 6. Stale State Flash When Switching Between Orgs or Boards

- **Affected:** `BoardsPage.tsx`, `BoardPage.tsx`
- **What goes wrong:**
  - React Router reuses the mounted `BoardPage` or `BoardsPage` component when navigating from `/orgs/A/boards/1` to `/orgs/B/boards/2` (for example, by clicking a live notification link in `Navbar.tsx`).
  - Because `board`, `boards`, and `error` aren't cleared when `orgId`/`boardId` changes, the user briefly sees the previous board's title, columns, and issues until the new `GET /boards` request resolves.
- **How to fix it:**
  - Reset `loading = true`, `error = null`, and clear the previous `board`/`boards`/`labels`/`members` inside a `useEffect` keyed on `[orgId]` or `[orgId, boardId]` before fetching the new workspace/board data, and ignore stale out-of-order responses with a cancellation flag (`let active = true`).

---

## 7. Missing UI to Rename Boards & Columns

- **Affected:** `BoardsPage.tsx`, `BoardPage.tsx`
- **What goes wrong:**
  - The backend already implements and validates `PUT /board` (rename board) and `PUT /section` (rename column) with real-time `board:updated` and `section:updated` WebSocket broadcasts.
  - Neither `BoardsPage.tsx` nor `BoardPage.tsx` exposes an edit button or inline input to rename a board or column after creation.
- **How to fix it:**
  - Add inline edit mode (or a quick edit icon) on board cards in `BoardsPage.tsx` calling `PUT /board`, and on column headers in `BoardPage.tsx` calling `PUT /section`, updating state / reloading on save.

---

## 8. Missing Global React `ErrorBoundary`

- **Affected:** `apps/frontend/src/main.tsx` or `apps/frontend/src/App.tsx`
- **What goes wrong:**
  - There is no React `ErrorBoundary` wrapping `<App />`. If any component throws an unexpected runtime error (e.g. malformed data or rendering edge case), React unmounts the whole tree and leaves the user staring at a blank white screen.
- **How to fix it:**
  - Wrap `<App />` in a lightweight class-based `ErrorBoundary` component that logs the error and renders a clean recovery card with a **"Reload App"** / **"Go to Workspaces"** button.

---

## 9. Missing Favicon (`404`) & Mailjet Spam Folder UX Hint

- **Affected:** `apps/frontend/index.html`, `apps/frontend/public/`, `AuthPage.tsx`, `OrganizationPage.tsx`
- **What goes wrong:**
  1. Browsers automatically request `/favicon.ico` on every visit, producing a `404` error in the Network tab because no icon exists in `public/` or `index.html`.
  2. Because production emails currently send via Mailjet using a Gmail sender without custom domain SPF/DKIM, OTP and invite emails often land in **Spam**, and the UI doesn't tell users to check Spam.
- **How to fix it:**
  - Add a simple FlowBoard SVG favicon in `apps/frontend/public/favicon.svg` and link it in `index.html` (`<link rel="icon" type="image/svg+xml" href="/favicon.svg" />`).
  - Append a brief note (e.g. *"Check your Spam folder if you don't see it within a minute."*) to the OTP sent notices in `AuthPage.tsx` and invite success toast in `OrganizationPage.tsx`.

---

## 10. Missing Frontend `lint` Script

- **Affected:** `apps/frontend/package.json`
- **What goes wrong:**
  - Root `package.json` defines `"lint": "turbo run lint"`, and `packages/eslint-config` exists in the monorepo, yet `apps/frontend/package.json` only has `dev`, `build`, and `preview` — so ESLint never checks frontend files in local dev or CI.
- **How to fix it:**
  - Wire a valid `lint` script in `apps/frontend/package.json` (using `packages/eslint-config` or `eslint` for React/TypeScript) so `turbo run lint` and CI can verify frontend code style and React Hook dependency rules automatically.

---

# Part 2 — Backend & WebSockets Bugs & Solutions

---

## 11. Long-Lived WebSockets Ignore 15m JWT Expiry, Logout & Password Reset

- **Affected:** `apps/websockets/src/auth.ts`, `apps/websockets/index.ts`, `apps/websockets/src/types.ts`
- **What goes wrong:**
  - `verifyWsToken()` verifies the JWT signature and `15m` expiration only once during the initial HTTP `upgrade` handshake.
  - Once connected, a WebSocket stays open indefinitely even after the JWT expires, after `POST /logout`, or after a `POST /reset-password` revokes refresh tokens.
- **How to fix it:**
  - Read `decoded.exp` during `verifyWsToken()` and store `tokenExpiresAt` on `AuthenticatedSocket`.
  - Inside the existing 30-second `heartbeatInterval` in `apps/websockets/index.ts`, close any socket whose `tokenExpiresAt <= Date.now()` (with a dedicated close code/reason such as `4001`) so the frontend refreshes its access token and reconnects cleanly.

---

## 12. `POST /accept` Invitation Acceptance Is Not Atomic

- **Affected:** `apps/backend/src/routes/organization.ts`
- **What goes wrong:**
  - `POST /accept` checks `if (invitation.status !== "PENDING")` *before* entering `prisma.$transaction`, then runs `tx.invitation.update({ where: { id: invitation.id }, ... })`.
  - If a user double-clicks **Accept & Join Workspace**, two concurrent requests both pass the pre-check and execute the transaction.
- **How to fix it:**
  - Inside `$transaction`, switch to `tx.invitation.updateMany({ where: { id: invitation.id, status: "PENDING" }, data: { status: "ACCEPTED" } })` and throw `AppError(400, "Invitation has already been used")` if `count === 0`.

---

## 13. Concurrent `/refresh` on an Expired Token Throws `P2025` (`404`)

- **Affected:** `apps/backend/src/routes/auth.ts`
- **What goes wrong:**
  - While active token rotation uses `prisma.refreshToken.deleteMany`, the expired-token branch (`if (!stored || stored.expiresAt < new Date() || ...)`) still calls `prisma.refreshToken.delete({ where: { id: stored.id } })`.
  - Two tabs calling `/refresh` simultaneously with the same expired cookie can race on that `.delete()` and return Prisma `P2025` (`404`) instead of `401`.
- **How to fix it:**
  - Change that expired-token cleanup `.delete(...)` to `.deleteMany({ where: { id: stored.id } })`.

---

## 14. `PUT /section/reorder` Lacks Float-Saturation Rebalance & `.finite()` Guard

- **Affected:** `apps/backend/src/routes/section.ts`, `apps/backend/src/schemas/index.ts`
- **What goes wrong:**
  - `PUT /issue/move` checks `needsPositionRebalance()` and re-spaces issues back to `1000, 2000, 3000...` when gaps shrink below `1e-6`, whereas `PUT /section/reorder` calls `computeFractionalPosition()` directly without rebalancing.
  - Additionally, `moveIssueSchema` and `reorderSectionSchema` accept optional `position: z.number().optional()` without `.finite()`, allowing `NaN` / `Infinity` if passed directly.
- **How to fix it:**
  - Apply `needsPositionRebalance(prevSec?.position, nextSec?.position)` and a `prisma.$transaction` column re-space inside `PUT /section/reorder`, and add `.finite()` (or remove client-supplied `position`) in `apps/backend/src/schemas/index.ts`.

---

## 15. `GET /comments` and `PUT /comment` Omit `avatarUrl` on Comment Authors

- **Affected:** `apps/backend/src/routes/comments.ts`
- **What goes wrong:**
  - `POST /comment` includes `avatarUrl: true` in `user.select`, whereas `GET /comments` and `PUT /comment` only select `{ id, email, name }`. Live `comment:updated` broadcasts and direct `GET /comments` calls therefore lack author avatars.
- **How to fix it:**
  - Extract a shared `commentUserSelect = { id: true, email: true, name: true, avatarUrl: true }` constant in `comments.ts` and reuse it in `GET /comments`, `POST /comment`, and `PUT /comment`.

---

## 16. Removed Org Members Keep Issue `assigneeId` & `DELETE /board` Emits No WS Event

- **Affected:** `apps/backend/src/routes/organization.ts`, `apps/backend/src/routes/board.ts`
- **What goes wrong:**
  - `DELETE /membership` revokes membership and kicks active board WS rooms, but leaves existing issues in that org assigned (`assigneeId`) to the removed user and leaves `boards:org:<orgId>` cache showing them until TTL.
  - `DELETE /board` deletes the board and clears `boards:org:<orgId>`, but connected teammates currently viewing that board receive no live WebSocket notification/eviction.
- **How to fix it:**
  - In `DELETE /membership`, clear `assigneeId: null` on issues in `orgId` assigned to `targetUserId` and call `invalidateOrgBoardsCache(orgId)`.
  - In `DELETE /board`, emit a `board:deleted` (or force-leave) realtime payload so open viewers redirect back to `/orgs/:orgId/boards`.

---

## 17. Orphaned Expired `OtpCode` Rows & WS JWT in Query String

- **Affected:** `apps/backend/src/lib/otp.ts`, `apps/websockets/src/auth.ts`
- **What goes wrong:**
  - Abandoned signup/reset `OtpCode` rows whose `expiresAt` passed are never pruned when new OTPs are created for other users.
  - Passing `?token=<JWT>` in the WebSocket connection URL causes HTTP reverse proxies and hosting logs to record the 15-minute access token in plaintext URL logs.
- **How to fix it:**
  - Prune expired OTP rows (`where: { expiresAt: { lt: new Date() } }`) alongside `createAndSendOtp` (similar to `RefreshToken` cleanup in `tokens.ts`).
  - Optionally exchange the JWT over REST (`POST /ws-ticket`) for a single-use 30-second opaque ticket stored in Redis, so the real JWT never appears in WebSocket query logs.
