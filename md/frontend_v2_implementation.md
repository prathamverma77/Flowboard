# FlowBoard Frontend v2 Implementation Guide

> **Scope:** Complete file-by-file upgrade of `apps/frontend` to match **Backend & WebSockets v2 (Phases 1–5)**.  
> **UI Approach:** Clean, modern Pro-SaaS Tailwind CSS v4 design with zero bloated dependencies (only adds `lucide-react` for crisp icons; uses native HTML5 drag-and-drop and Google Identity Services script).  
> **Compatibility:** Written for React 19, React Router v7, Vite 6, and TypeScript `strict: true`.

---

## Table of Contents
1. [What Frontend v2 Upgrades & Why](#1-what-frontend-v2-upgrades--why)
2. [Setup & Environment Variables](#2-setup--environment-variables)
3. [File Map (Updated vs. Created)](#3-file-map-updated-vs-created)
4. [Core Types, API Client & Contexts](#4-core-types-api-client--contexts)
   - [EDIT: `apps/frontend/index.html`](#edit-appsfrontendindexhtml)
   - [EDIT: `apps/frontend/src/types/index.ts`](#edit-appsfrontendsrctypesindexts)
   - [EDIT: `apps/frontend/src/lib/api.ts`](#edit-appsfrontendsrclibapits)
   - [EDIT: `apps/frontend/src/context/AuthContext.tsx`](#edit-appsfrontendsrccontextauthcontexttsx)
   - [CREATE: `apps/frontend/src/context/RealtimeContext.tsx`](#create-appsfrontendsrccontextrealtimecontexttsx)
5. [Shared UI Components](#5-shared-ui-components)
   - [EDIT: `apps/frontend/src/components/Navbar.tsx`](#edit-appsfrontendsrccomponentsnavbartsx)
   - [CREATE: `apps/frontend/src/components/ProfileModal.tsx`](#create-appsfrontendsrccomponentsprofilemodaltsx)
   - [CREATE: `apps/frontend/src/components/ActivityDrawer.tsx`](#create-appsfrontendsrccomponentsactivitydrawertsx)
   - [EDIT: `apps/frontend/src/components/IssueModal.tsx`](#edit-appsfrontendsrccomponentsissuemodaltsx)
6. [Pages & Routing](#6-pages--routing)
   - [EDIT: `apps/frontend/src/pages/AuthPage.tsx`](#edit-appsfrontendsrcpagesauthpagetsx)
   - [CREATE: `apps/frontend/src/pages/InvitePage.tsx`](#create-appsfrontendsrcpagesinvitepagetsx)
   - [EDIT: `apps/frontend/src/pages/OrganizationPage.tsx`](#edit-appsfrontendsrcpagesorganizationpagetsx)
   - [EDIT: `apps/frontend/src/pages/BoardsPage.tsx`](#edit-appsfrontendsrcpagesboardspagetsx)
   - [EDIT: `apps/frontend/src/pages/BoardPage.tsx`](#edit-appsfrontendsrcpagesboardpagetsx)
   - [EDIT: `apps/frontend/src/App.tsx`](#edit-appsfrontendsrcapptsx)
7. [Verification Checklist](#7-verification-checklist)

---

## 1. What Frontend v2 Upgrades & Why

| Area | v1 State | v2 Upgrade |
| :--- | :--- | :--- |
| **Auth & Tokens** | Open signup, no OTP, no cookies, no refresh on `401`. | `credentials: "include"` + automatic `/refresh` retry lock on `401`, 6-digit OTP verification, resend OTP, forgot/reset password, Google Sign-In (`POST /auth/google`), and Profile editor (`PATCH /me`). |
| **Teams & Invites** | Instant-add by email, no member roles UI. | Tokenized `/invite?token=...` acceptance flow (preserves redirect across login), pending invitations list + revoke, member list, role promote/demote, ownership transfer, and leave/remove. |
| **Kanban & Filters** | Basic title/description cards, no drag-and-drop order persistence. | Native HTML5 drag-and-drop for both cards (`PUT /issue/move`) and columns (`PUT /section/reorder`) using `prevId`/`nextId` fractional indexing; search, priority, assignee & label filters; org label manager; due dates; board & issue activity logs. |
| **Real-time & Notifications** | Client relayed fake DB mutations over WS; raw `userId` presence; no notifications. | Single app-wide `RealtimeContext` socket: live `notification:new` bell across all pages, rich `PresenceUser[]` avatar stack on boards, listen-only server-authoritative DB updates, plus ephemeral `issue:dragging` & `comment:typing` indicators. |

---

## 2. Setup & Environment Variables

### Install `lucide-react`
From `apps/frontend`:
```powershell
bun add lucide-react
```

### `apps/frontend/.env`
```env
VITE_API_URL=http://localhost:3001
VITE_WS_URL=ws://localhost:3002
# Optional: leave blank if you haven't set up Google Cloud OAuth yet
VITE_GOOGLE_CLIENT_ID=
```

> **Note:** You can safely delete `apps/frontend/src/hooks/useBoardSocket.ts` once `RealtimeContext.tsx` is wired—one shared app-wide WebSocket connection replaces the board-only hook so live notifications work on `/orgs` and `/boards` too.

---

## 3. File Map (Updated vs. Created)

```text
apps/frontend/
├── index.html                          [EDIT] Add Google Identity Services script
└── src/
    ├── types/index.ts                  [EDIT] All v2 models, filters, notifications, activity & WS types
    ├── lib/api.ts                      [EDIT] credentials: "include" + shared auto-refresh on 401
    ├── context/
    │   ├── AuthContext.tsx             [EDIT] OTP, Google OAuth, forgot/reset password, profile, logout
    │   └── RealtimeContext.tsx         [CREATE] Single WS connection for live notifications + board rooms
    ├── components/
    │   ├── Navbar.tsx                  [EDIT] NotificationBell dropdown + ProfileModal trigger + user avatar
    │   ├── ProfileModal.tsx            [CREATE] Edit name & avatarUrl via PATCH /me
    │   ├── ActivityDrawer.tsx          [CREATE] Slide-over board activity timeline
    │   └── IssueModal.tsx              [EDIT] Assignee, labels, due date, typing indicator, comment edit/delete, history
    ├── pages/
    │   ├── AuthPage.tsx                [EDIT] Signin / Signup -> OTP / Forgot -> Reset / Google Sign-In
    │   ├── InvitePage.tsx              [CREATE] Accept tokenized invite at /invite?token=...
    │   ├── OrganizationPage.tsx        [EDIT] Orgs + Team Members, Roles, Ownership Transfer & Pending Invites
    │   ├── BoardsPage.tsx              [EDIT] Boards grid + Org Labels Manager
    │   └── BoardPage.tsx               [EDIT] Filters, rich presence avatars, drag-drop cards/columns, live indicators
    └── App.tsx                         [EDIT] Wire RealtimeProvider, /invite route, ?redirect= preservation
```

---

## 4. Core Types, API Client & Contexts

### EDIT: `apps/frontend/index.html`

**Why:** Loads Google Identity Services (`gsi/client`) asynchronously so the Google Sign-In button renders cleanly when `VITE_GOOGLE_CLIENT_ID` is configured.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>FlowBoard — Collaborative Kanban</title>
    <script src="https://accounts.google.com/gsi/client" async defer></script>
  </head>
  <body class="bg-slate-50 text-slate-900 antialiased">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

---

### EDIT: `apps/frontend/src/types/index.ts`

**Why:** Adds all Phase 2–5 types (`PresenceUser`, `OrgMember`, `Invitation`, `Label`, `ActivityLog`, `AppNotification`, updated `Issue` with `assignee`, `reporter`, `labels`, `dueDate`, `_count`, and v2 WebSocket events).

```ts
export type Role = "OWNER" | "ADMIN" | "MEMBER";
export type Priority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

export type ActivityAction =
  | "ISSUE_CREATED"
  | "ISSUE_UPDATED"
  | "ISSUE_MOVED"
  | "ISSUE_ASSIGNED"
  | "COMMENT_ADDED"
  | "SECTION_CREATED"
  | "SECTION_DELETED";

export type NotificationType = "ISSUE_ASSIGNED" | "COMMENT_ADDED" | "ORG_INVITE";

export interface User {
  id: string;
  email: string;
  name?: string | null;
  avatarUrl?: string | null;
  isVerified?: boolean;
  hasPassword?: boolean;
}

export interface PresenceUser {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
}

export interface Organization {
  id: string;
  name: string;
  description?: string | null;
  role: Role;
  _count?: {
    boards: number;
    memberships: number;
  };
}

export interface OrgMember {
  membershipId: string;
  userId: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  role: Role;
  joinedAt: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: "ADMIN" | "MEMBER";
  status: "PENDING" | "ACCEPTED" | "REVOKED";
  expiresAt: string;
  createdAt: string;
  invitedBy?: {
    id: string;
    email: string;
    name: string | null;
  };
}

export interface Label {
  id: string;
  name: string;
  color: string;
  orgId: string;
}

export interface IssueLabelEntry {
  issueId: string;
  labelId: string;
  label: Label;
}

export interface Comment {
  id: string;
  content: string;
  issueId: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
  user?: PresenceUser;
}

export interface ActivityLog {
  id: string;
  boardId: string;
  issueId: string | null;
  userId: string;
  action: ActivityAction;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  user: PresenceUser;
  issue?: { id: string; title: string } | null;
}

export interface Issue {
  id: string;
  title: string;
  description?: string | null;
  position: number;
  priority: Priority;
  dueDate?: string | null;
  boardId: string;
  sectionId: string;
  reporterId?: string | null;
  assigneeId?: string | null;
  assignee?: PresenceUser | null;
  reporter?: PresenceUser | null;
  labels?: IssueLabelEntry[];
  _count?: {
    comments: number;
  };
  comments?: Comment[];
  activities?: ActivityLog[];
  createdAt: string;
  updatedAt: string;
}

export interface Section {
  id: string;
  title: string;
  position: number;
  boardId: string;
  issues: Issue[];
  createdAt: string;
  updatedAt: string;
}

export interface Board {
  id: string;
  title: string;
  orgId: string;
  sections: Section[];
  createdAt: string;
  updatedAt: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  type: NotificationType | string;
  title: string;
  message: string;
  link: string | null;
  isRead: boolean;
  createdAt: string;
}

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

export type IncomingWsMessage =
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
      data: any;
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
      notification: AppNotification;
    }
  | {
      type: "error";
      message: string;
    };
```

---

### EDIT: `apps/frontend/src/lib/api.ts`

**Why:**
- Sends `credentials: "include"` on every request so `HttpOnly` refresh cookies work across `localhost:5173` ➔ `localhost:3001`.
- Implements a **single-flight refresh lock** (`refreshAccessToken`): if 3 API calls hit `401` simultaneously when the access token expires, only 1 `POST /refresh` runs, updates `localStorage`, emits `flowboard:token-refreshed` (so React state + WS reconnect pick up the new token), and retries all pending requests seamlessly.
- Attaches extra response properties (`needsVerification`, `email`) on thrown `ApiError` so `AuthPage` can redirect unverified sign-ins straight to the OTP screen.

```ts
export const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3001";

export const TOKEN_STORAGE_KEY = "flowboard_token";
export const USER_STORAGE_KEY = "flowboard_user";

export class ApiError extends Error {
  status: number;
  needsVerification?: boolean;
  email?: string;

  constructor(
    status: number,
    message: string,
    extra?: { needsVerification?: boolean; email?: string }
  ) {
    super(message);
    this.status = status;
    this.needsVerification = extra?.needsVerification;
    this.email = extra?.email;
  }
}

let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_URL}/refresh`, {
        method: "POST",
        credentials: "include",
      });

      if (!res.ok) {
        return null;
      }

      const data = (await res.json()) as { token?: string };
      if (!data.token) {
        return null;
      }

      localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
      window.dispatchEvent(
        new CustomEvent("flowboard:token-refreshed", { detail: data.token })
      );
      return data.token;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export function clearStoredSession(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(USER_STORAGE_KEY);
  window.dispatchEvent(new Event("flowboard:auth-expired"));
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  retryOn401 = true
): Promise<T> {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY);

  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
    credentials: "include",
  });

  // Attempt silent refresh once on 401 (skip for auth endpoints themselves)
  const isAuthEndpoint =
    path.startsWith("/signin") ||
    path.startsWith("/signup") ||
    path.startsWith("/refresh") ||
    path.startsWith("/verify-otp") ||
    path.startsWith("/auth/google");

  if (response.status === 401 && retryOn401 && !isAuthEndpoint && token) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      return apiFetch<T>(path, options, false);
    }
    clearStoredSession();
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message =
      (Array.isArray(data.details) && data.details[0]?.message) ||
      data.error ||
      `Request failed (${response.status})`;

    throw new ApiError(response.status, message, {
      needsVerification: Boolean(data.needsVerification),
      email: typeof data.email === "string" ? data.email : undefined,
    });
  }

  return data as T;
}
```

---

### EDIT: `apps/frontend/src/context/AuthContext.tsx`

**Why:** Supports all Phase 2 auth endpoints (`/signup` ➔ OTP, `/verify-otp`, `/resend-otp`, `/signin`, `/auth/google`, `/forgot-password`, `/reset-password`, `/logout`, `/me`, `PATCH /me`) and syncs automatically with silent token refreshes.

```tsx
import { createContext, useContext, useEffect, useState } from "react";
import {
  apiFetch,
  TOKEN_STORAGE_KEY,
  USER_STORAGE_KEY,
} from "../lib/api";
import type { User } from "../types";

interface AuthResponse {
  token: string;
  user: User;
}

interface SignupResponse {
  message: string;
  needsVerification: boolean;
  email: string;
}

interface AuthContextValue {
  user: User | null;
  token: string | null;
  signin: (email: string, password: string) => Promise<void>;
  signup: (email: string, password: string, name?: string) => Promise<SignupResponse>;
  verifyOtp: (email: string, code: string) => Promise<void>;
  resendOtp: (email: string) => Promise<void>;
  googleSignin: (idToken: string) => Promise<void>;
  forgotPassword: (email: string) => Promise<void>;
  resetPassword: (email: string, code: string, newPassword: string) => Promise<void>;
  updateProfile: (payload: { name?: string; avatarUrl?: string | null }) => Promise<User>;
  signout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_STORAGE_KEY)
  );
  const [user, setUser] = useState<User | null>(readStoredUser);

  const saveSession = (data: AuthResponse) => {
    localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
  };

  // Keep React state in sync when api.ts silently refreshes or expires session
  useEffect(() => {
    const onRefreshed = (e: Event) => {
      const nextToken = (e as CustomEvent<string>).detail;
      if (nextToken) setToken(nextToken);
    };
    const onExpired = () => {
      setToken(null);
      setUser(null);
    };

    window.addEventListener("flowboard:token-refreshed", onRefreshed);
    window.addEventListener("flowboard:auth-expired", onExpired);
    return () => {
      window.removeEventListener("flowboard:token-refreshed", onRefreshed);
      window.removeEventListener("flowboard:auth-expired", onExpired);
    };
  }, []);

  // Hydrate latest user profile on startup if logged in
  useEffect(() => {
    if (!token) return;
    let active = true;
    apiFetch<{ user: User }>("/me")
      .then((res) => {
        if (!active) return;
        localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(res.user));
        setUser(res.user);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token]);

  const signin = async (email: string, password: string) => {
    const data = await apiFetch<AuthResponse>("/signin", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    saveSession(data);
  };

  const signup = async (email: string, password: string, name?: string) => {
    return apiFetch<SignupResponse>("/signup", {
      method: "POST",
      body: JSON.stringify({ email, password, ...(name ? { name } : {}) }),
    });
  };

  const verifyOtp = async (email: string, code: string) => {
    const data = await apiFetch<AuthResponse>("/verify-otp", {
      method: "POST",
      body: JSON.stringify({ email, code }),
    });
    saveSession(data);
  };

  const resendOtp = async (email: string) => {
    await apiFetch<{ message: string }>("/resend-otp", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
  };

  const googleSignin = async (idToken: string) => {
    const data = await apiFetch<AuthResponse>("/auth/google", {
      method: "POST",
      body: JSON.stringify({ idToken }),
    });
    saveSession(data);
  };

  const forgotPassword = async (email: string) => {
    await apiFetch<{ message: string }>("/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
  };

  const resetPassword = async (
    email: string,
    code: string,
    newPassword: string
  ) => {
    await apiFetch<{ message: string }>("/reset-password", {
      method: "POST",
      body: JSON.stringify({ email, code, newPassword }),
    });
  };

  const updateProfile = async (payload: {
    name?: string;
    avatarUrl?: string | null;
  }) => {
    const res = await apiFetch<{ user: User }>("/me", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(res.user));
    setUser(res.user);
    return res.user;
  };

  const signout = async () => {
    try {
      await apiFetch("/logout", { method: "POST" }, false);
    } catch {
      // Clear local session even if server request fails
    }
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        signin,
        signup,
        verifyOtp,
        resendOtp,
        googleSignin,
        forgotPassword,
        resetPassword,
        updateProfile,
        signout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return ctx;
}
```

---

### CREATE: `apps/frontend/src/context/RealtimeContext.tsx`

**Why:**
- Maintains **one** authenticated WebSocket connection whenever the user has an access `token`—meaning `notification:new` arrives in real time on **every page** (`/orgs`, `/boards`, and `/boards/:boardId`).
- Exposes `joinBoard(boardId)`, `leaveBoard(boardId)`, `emitDragging(...)`, `emitTyping(...)`, and an event subscription (`subscribe(handler)`) for `BoardPage` and `IssueModal`.
- Tracks `notifications` + `unreadCount` centrally (fetches initial `GET /notifications` on login and prepends `notification:new` live), plus `markNotificationRead(notificationId?)`.

```tsx
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useAuth } from "./AuthContext";
import { apiFetch } from "../lib/api";
import type {
  AppNotification,
  IncomingWsMessage,
  PresenceUser,
} from "../types";

const WS_URL = import.meta.env.VITE_WS_URL || "ws://localhost:3002";

type WsStatus = "connecting" | "connected" | "disconnected";
type MessageListener = (msg: IncomingWsMessage) => void;

interface RealtimeContextValue {
  wsStatus: WsStatus;
  wsError: string | null;
  onlineUsers: PresenceUser[];
  notifications: AppNotification[];
  unreadCount: number;
  joinBoard: (boardId: string) => void;
  leaveBoard: (boardId: string) => void;
  emitDragging: (boardId: string, issueId: string, isDragging: boolean) => void;
  emitTyping: (boardId: string, issueId: string, isTyping: boolean) => void;
  subscribe: (listener: MessageListener) => () => void;
  markNotificationRead: (notificationId?: string) => Promise<void>;
  refreshNotifications: () => Promise<void>;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { token } = useAuth();
  const [wsStatus, setWsStatus] = useState<WsStatus>("disconnected");
  const [wsError, setWsError] = useState<string | null>(null);
  const [onlineUsers, setOnlineUsers] = useState<PresenceUser[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const socketRef = useRef<WebSocket | null>(null);
  const activeBoardRef = useRef<string | null>(null);
  const listenersRef = useRef<Set<MessageListener>>(new Set());

  const refreshNotifications = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiFetch<{
        notifications: AppNotification[];
        unreadCount: number;
      }>("/notifications");
      setNotifications(data.notifications);
      setUnreadCount(data.unreadCount);
    } catch {
      // Ignore transient errors
    }
  }, [token]);

  useEffect(() => {
    if (!token) {
      setNotifications([]);
      setUnreadCount(0);
      setOnlineUsers([]);
      setWsStatus("disconnected");
      return;
    }

    void refreshNotifications();

    let isUnmounted = false;
    let reconnectTimer: number | undefined;

    const connect = () => {
      if (isUnmounted) return;
      setWsStatus("connecting");
      setWsError(null);

      const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
      socketRef.current = ws;

      ws.onopen = () => {
        if (isUnmounted) return;
        setWsStatus("connected");
        // Auto-rejoin active board room after reconnect
        if (activeBoardRef.current) {
          ws.send(
            JSON.stringify({
              type: "join_board",
              boardId: activeBoardRef.current,
            })
          );
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as IncomingWsMessage;

          if (msg.type === "room_state") {
            setOnlineUsers(msg.users);
          } else if (msg.type === "user_joined") {
            setOnlineUsers((prev) =>
              prev.some((u) => u.id === msg.user.id)
                ? prev
                : [...prev, msg.user]
            );
          } else if (msg.type === "user_left") {
            setOnlineUsers((prev) => prev.filter((u) => u.id !== msg.userId));
          } else if (msg.type === "notification:new") {
            setNotifications((prev) => [msg.notification, ...prev].slice(0, 30));
            setUnreadCount((c) => c + 1);
          } else if (msg.type === "error") {
            setWsError(msg.message);
          }

          for (const listener of listenersRef.current) {
            listener(msg);
          }
        } catch {
          // Ignore invalid JSON frames
        }
      };

      ws.onclose = () => {
        if (isUnmounted) return;
        setWsStatus("disconnected");
        setOnlineUsers([]);
        reconnectTimer = window.setTimeout(connect, 2500);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      isUnmounted = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const ws = socketRef.current;
      if (ws) {
        if (ws.readyState === WebSocket.OPEN && activeBoardRef.current) {
          ws.send(
            JSON.stringify({
              type: "leave_board",
              boardId: activeBoardRef.current,
            })
          );
        }
        ws.close();
      }
      socketRef.current = null;
    };
  }, [token, refreshNotifications]);

  const sendSafe = useCallback((payload: unknown) => {
    const ws = socketRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const joinBoard = useCallback(
    (boardId: string) => {
      activeBoardRef.current = boardId;
      setOnlineUsers([]);
      sendSafe({ type: "join_board", boardId });
    },
    [sendSafe]
  );

  const leaveBoard = useCallback(
    (boardId: string) => {
      if (activeBoardRef.current === boardId) {
        activeBoardRef.current = null;
      }
      setOnlineUsers([]);
      sendSafe({ type: "leave_board", boardId });
    },
    [sendSafe]
  );

  const emitDragging = useCallback(
    (boardId: string, issueId: string, isDragging: boolean) => {
      sendSafe({ type: "issue:dragging", boardId, issueId, isDragging });
    },
    [sendSafe]
  );

  const emitTyping = useCallback(
    (boardId: string, issueId: string, isTyping: boolean) => {
      sendSafe({ type: "comment:typing", boardId, issueId, isTyping });
    },
    [sendSafe]
  );

  const subscribe = useCallback((listener: MessageListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const markNotificationRead = useCallback(async (notificationId?: string) => {
    await apiFetch("/notifications/read", {
      method: "PATCH",
      body: JSON.stringify(notificationId ? { notificationId } : {}),
    });

    if (notificationId) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === notificationId ? { ...n, isRead: true } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } else {
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    }
  }, []);

  return (
    <RealtimeContext.Provider
      value={{
        wsStatus,
        wsError,
        onlineUsers,
        notifications,
        unreadCount,
        joinBoard,
        leaveBoard,
        emitDragging,
        emitTyping,
        subscribe,
        markNotificationRead,
        refreshNotifications,
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    throw new Error("useRealtime must be used inside <RealtimeProvider>");
  }
  return ctx;
}
```

---

## 5. Shared UI Components

### EDIT: `apps/frontend/src/components/Navbar.tsx`

**Why:** Adds a live Notification Bell dropdown (`unreadCount` badge, click to jump to board & mark read, "Mark all read") and a User Avatar/Profile trigger that opens `ProfileModal`.

```tsx
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, CheckCheck, Kanban, LogOut, User as UserIcon } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import ProfileModal from "./ProfileModal";

export function UserAvatar({
  name,
  email,
  avatarUrl,
  size = "sm",
}: {
  name?: string | null;
  email: string;
  avatarUrl?: string | null;
  size?: "xs" | "sm" | "md";
}) {
  const dims =
    size === "xs"
      ? "h-6 w-6 text-[11px]"
      : size === "md"
        ? "h-9 w-9 text-sm"
        : "h-7 w-7 text-xs";
  const initial = (name || email).charAt(0).toUpperCase();

  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name || email}
        className={`${dims} rounded-full object-cover ring-2 ring-white`}
      />
    );
  }

  return (
    <span
      className={`${dims} inline-flex items-center justify-center rounded-full bg-indigo-600 font-semibold text-white ring-2 ring-white`}
    >
      {initial}
    </span>
  );
}

export default function Navbar({ subtitle }: { subtitle?: string }) {
  const { user, signout } = useAuth();
  const { notifications, unreadCount, markNotificationRead } = useRealtime();
  const navigate = useNavigate();

  const [bellOpen, setBellOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const handleNotificationClick = async (
    id: string,
    isRead: boolean,
    link: string | null
  ) => {
    if (!isRead) {
      await markNotificationRead(id);
    }
    setBellOpen(false);
    if (link) {
      navigate(link);
    }
  };

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              to="/orgs"
              className="flex items-center gap-2 text-base font-bold tracking-tight text-slate-900 hover:text-indigo-600"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
                <Kanban className="h-4 w-4" />
              </span>
              FlowBoard
            </Link>
            {subtitle && (
              <>
                <span className="text-slate-300">/</span>
                <span className="truncate text-sm font-medium text-slate-600">
                  {subtitle}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Live Notification Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setBellOpen((o) => !o)}
                className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                title="Notifications"
              >
                <Bell className="h-5 w-5" />
                {unreadCount > 0 && (
                  <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>

              {bellOpen && (
                <div className="absolute right-0 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                    <span className="text-sm font-semibold text-slate-800">
                      Notifications
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void markNotificationRead()}
                        className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        Mark all read
                      </button>
                    )}
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <p className="px-4 py-8 text-center text-sm text-slate-400">
                        You're all caught up.
                      </p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() =>
                            void handleNotificationClick(n.id, n.isRead, n.link)
                          }
                          className={`w-full px-4 py-3 text-left transition hover:bg-slate-50 ${
                            n.isRead ? "bg-white" : "bg-indigo-50/60"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-900">
                              {n.title}
                            </p>
                            {!n.isRead && (
                              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-indigo-600" />
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-600">
                            {n.message}
                          </p>
                          <p className="mt-1 text-[10px] text-slate-400">
                            {new Date(n.createdAt).toLocaleString()}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Profile Button */}
            {user && (
              <button
                type="button"
                onClick={() => setProfileOpen(true)}
                className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <UserAvatar
                  name={user.name}
                  email={user.email}
                  avatarUrl={user.avatarUrl}
                  size="xs"
                />
                <span className="hidden max-w-32 truncate sm:inline">
                  {user.name || user.email}
                </span>
                <UserIcon className="h-3.5 w-3.5 text-slate-400 sm:hidden" />
              </button>
            )}

            <button
              type="button"
              onClick={() => void signout()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      {profileOpen && (
        <ProfileModal onClose={() => setProfileOpen(false)} />
      )}
    </>
  );
}
```

---

### CREATE: `apps/frontend/src/components/ProfileModal.tsx`

**Why:** Lets users update their display `name` and `avatarUrl` via `PATCH /me` so rich presence avatars & assignee pickers look polished.

```tsx
import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { UserAvatar } from "./Navbar";

export default function ProfileModal({ onClose }: { onClose: () => void }) {
  const { user, updateProfile } = useAuth();
  const [name, setName] = useState(user?.name || "");
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await updateProfile({
        name: name.trim() || undefined,
        avatarUrl: avatarUrl.trim() ? avatarUrl.trim() : null,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update profile");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900">Your Profile</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex items-center gap-3 rounded-xl bg-slate-50 p-3">
          <UserAvatar
            name={name || user.name}
            email={user.email}
            avatarUrl={avatarUrl || null}
            size="md"
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-slate-900">
              {name || "Unnamed User"}
            </p>
            <p className="truncate text-xs text-slate-500">{user.email}</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error && (
            <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Display Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Pratham Verma"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Avatar Image URL (optional)
            </label>
            <input
              type="url"
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder="https://example.com/avatar.png"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save Profile"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
```

---

### CREATE: `apps/frontend/src/components/ActivityDrawer.tsx`

**Why:** Displays the board's live chronological audit trail (`GET /board/:boardId/activity`) in a clean slide-over panel.

```tsx
import { useEffect, useState } from "react";
import { History, X } from "lucide-react";
import { apiFetch } from "../lib/api";
import type { ActivityLog } from "../types";
import { UserAvatar } from "./Navbar";

export function formatActivityMessage(item: ActivityLog): string {
  const actor = item.user.name || item.user.email;
  const meta = item.metadata || {};
  const issueTitle = item.issue?.title || (meta.title as string) || "an issue";

  switch (item.action) {
    case "ISSUE_CREATED":
      return `${actor} created "${issueTitle}" in ${String(meta.sectionTitle || "column")}`;
    case "ISSUE_MOVED":
      return `${actor} moved "${issueTitle}" to ${String(meta.toSectionTitle || "another column")}`;
    case "ISSUE_ASSIGNED":
      return `${actor} updated assignee on "${issueTitle}"`;
    case "ISSUE_UPDATED":
      return `${actor} updated "${issueTitle}"`;
    case "COMMENT_ADDED":
      return `${actor} commented on "${issueTitle}"`;
    case "SECTION_CREATED":
      return `${actor} added column "${String(meta.title || "")}"`;
    case "SECTION_DELETED":
      return `${actor} deleted column "${String(meta.title || "")}"`;
    default:
      return `${actor} performed ${item.action}`;
  }
}

export default function ActivityDrawer({
  boardId,
  onClose,
}: {
  boardId: string;
  onClose: () => void;
}) {
  const [activities, setActivities] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiFetch<{ activities: ActivityLog[] }>(`/board/${boardId}/activity`)
      .then((res) => setActivities(res.activities))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [boardId]);

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-900/30 backdrop-blur-xs"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Board Activity
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <p className="text-sm text-slate-400">Loading activity...</p>
          ) : activities.length === 0 ? (
            <p className="text-sm text-slate-400">No activity recorded yet.</p>
          ) : (
            <div className="space-y-4">
              {activities.map((a) => (
                <div key={a.id} className="flex items-start gap-3">
                  <UserAvatar
                    name={a.user.name}
                    email={a.user.email}
                    avatarUrl={a.user.avatarUrl}
                    size="xs"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs leading-relaxed text-slate-700">
                      {formatActivityMessage(a)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {new Date(a.createdAt).toLocaleString()}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
```

---

### EDIT: `apps/frontend/src/components/IssueModal.tsx`

**Why:**
- Full Pro-Kanban issue editor: edit title, description, priority, due date, assignee (from org members), and organization labels via `PUT /issue`.
- Shows issue activity timeline (`GET /issue/:issueId`).
- Live comments: add (`POST /comment`), inline edit (`PUT /comment`), delete (`DELETE /comment/:commentId`), plus real-time `"Teammate is typing..."` via `emitTyping` and `comment:typing`.

```tsx
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Calendar, Check, Pencil, Trash2, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import { apiFetch } from "../lib/api";
import type {
  Comment,
  Issue,
  Label,
  OrgMember,
  PresenceUser,
  Priority,
} from "../types";
import { formatActivityMessage } from "./ActivityDrawer";
import { UserAvatar } from "./Navbar";

interface IssueModalProps {
  issueId: string;
  boardId: string;
  members: OrgMember[];
  orgLabels: Label[];
  canAdminDeleteComment: boolean;
  onClose: () => void;
  onChanged: () => void;
}

const PRIORITIES: Priority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];

export default function IssueModal({
  issueId,
  boardId,
  members,
  orgLabels,
  canAdminDeleteComment,
  onClose,
  onChanged,
}: IssueModalProps) {
  const { user } = useAuth();
  const { subscribe, emitTyping } = useRealtime();

  const [issue, setIssue] = useState<Issue | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Editable fields
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("MEDIUM");
  const [dueDate, setDueDate] = useState("");
  const [assigneeId, setAssigneeId] = useState<string>("");
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>([]);

  // Comments & typing state
  const [newComment, setNewComment] = useState("");
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState("");
  const [typingUsers, setTypingUsers] = useState<Record<string, PresenceUser>>({});
  const typingTimerRef = useRef<number | null>(null);

  const loadIssue = useCallback(async () => {
    try {
      const data = await apiFetch<{ issue: Issue }>(`/issue/${issueId}`);
      setIssue(data.issue);
      setTitle(data.issue.title);
      setDescription(data.issue.description || "");
      setPriority(data.issue.priority);
      setDueDate(
        data.issue.dueDate ? data.issue.dueDate.slice(0, 10) : ""
      );
      setAssigneeId(data.issue.assigneeId || "");
      setSelectedLabelIds(
        (data.issue.labels || []).map((entry) => entry.labelId)
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load issue");
    } finally {
      setLoading(false);
    }
  }, [issueId]);

  useEffect(() => {
    void loadIssue();
  }, [loadIssue]);

  // Listen for live comment updates, issue edits, and typing indicators
  useEffect(() => {
    return subscribe((msg) => {
      if (msg.type === "comment:typing" && msg.issueId === issueId) {
        setTypingUsers((prev) => {
          const next = { ...prev };
          if (msg.isTyping) {
            next[msg.user.id] = msg.user;
          } else {
            delete next[msg.user.id];
          }
          return next;
        });
        return;
      }

      if (msg.type === "user_left") {
        setTypingUsers((prev) => {
          if (!prev[msg.userId]) return prev;
          const next = { ...prev };
          delete next[msg.userId];
          return next;
        });
        return;
      }

      if (
        (msg.type === "comment:created" ||
          msg.type === "comment:updated" ||
          msg.type === "comment:deleted") &&
        msg.data?.issueId === issueId
      ) {
        void loadIssue();
        return;
      }

      if (msg.type === "issue:updated" && msg.data?.issue?.id === issueId) {
        void loadIssue();
      }
    });
  }, [issueId, loadIssue, subscribe]);

  // Stop typing signal on unmount
  useEffect(() => {
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      emitTyping(boardId, issueId, false);
    };
  }, [boardId, emitTyping, issueId]);

  const handleSaveIssue = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setError(null);

    try {
      await apiFetch("/issue", {
        method: "PUT",
        body: JSON.stringify({
          issueId,
          title: title.trim(),
          description: description.trim() ? description.trim() : null,
          priority,
          dueDate: dueDate ? new Date(`${dueDate}T12:00:00.000Z`).toISOString() : null,
          assigneeId: assigneeId || null,
          labelIds: selectedLabelIds,
        }),
      });
      await loadIssue();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save issue");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteIssue = async () => {
    try {
      await apiFetch(`/issue/${issueId}`, { method: "DELETE" });
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete issue");
    }
  };

  const toggleLabel = (labelId: string) => {
    setSelectedLabelIds((prev) =>
      prev.includes(labelId)
        ? prev.filter((id) => id !== labelId)
        : [...prev, labelId]
    );
  };

  const handleCommentInput = (value: string) => {
    setNewComment(value);
    emitTyping(boardId, issueId, value.trim().length > 0);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      emitTyping(boardId, issueId, false);
    }, 2000);
  };

  const handleAddComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!newComment.trim()) return;
    try {
      await apiFetch("/comment", {
        method: "POST",
        body: JSON.stringify({ issueId, content: newComment.trim() }),
      });
      setNewComment("");
      emitTyping(boardId, issueId, false);
      await loadIssue();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to post comment");
    }
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    if (!editingCommentText.trim()) return;
    try {
      await apiFetch("/comment", {
        method: "PUT",
        body: JSON.stringify({
          commentId,
          content: editingCommentText.trim(),
        }),
      });
      setEditingCommentId(null);
      setEditingCommentText("");
      await loadIssue();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update comment");
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await apiFetch(`/comment/${commentId}`, { method: "DELETE" });
      await loadIssue();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete comment");
    }
  };

  const activeTypers = Object.values(typingUsers);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">
            ISSUE #{issueId.slice(-6).toUpperCase()}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDeleteIssue()}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <p className="text-sm text-slate-500">Loading issue details...</p>
          ) : (
            <div className="space-y-6">
              {error && (
                <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {error}
                </div>
              )}

              {/* Edit Form */}
              <form onSubmit={handleSaveIssue} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    Title
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium focus:border-indigo-500 focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    Description
                  </label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Add context, acceptance criteria, or notes..."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600">
                      Priority
                    </label>
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as Priority)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    >
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600">
                      Assignee
                    </label>
                    <select
                      value={assigneeId}
                      onChange={(e) => setAssigneeId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="">Unassigned</option>
                      {members.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.name || m.email}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600">
                      Due Date
                    </label>
                    <div className="relative mt-1">
                      <Calendar className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                      <input
                        type="date"
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-2 text-sm focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Labels selector */}
                {orgLabels.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600">
                      Labels
                    </label>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {orgLabels.map((lbl) => {
                        const active = selectedLabelIds.includes(lbl.id);
                        return (
                          <button
                            key={lbl.id}
                            type="button"
                            onClick={() => toggleLabel(lbl.id)}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                              active
                                ? "border-slate-900 bg-slate-900 text-white"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: lbl.color }}
                            />
                            {lbl.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs text-slate-400">
                    {issue?.reporter
                      ? `Reported by ${issue.reporter.name || issue.reporter.email}`
                      : ""}
                  </span>
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {saving ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </form>

              {/* Comments Section */}
              <div className="border-t border-slate-200 pt-5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Comments ({issue?.comments?.length || 0})
                </h3>

                <div className="mt-3 space-y-3">
                  {(issue?.comments || []).map((c: Comment) => {
                    const isAuthor = c.userId === user?.id;
                    const canDelete = isAuthor || canAdminDeleteComment;
                    const isEditing = editingCommentId === c.id;

                    return (
                      <div
                        key={c.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <UserAvatar
                              name={c.user?.name}
                              email={c.user?.email || "?"}
                              avatarUrl={c.user?.avatarUrl}
                              size="xs"
                            />
                            <span className="text-xs font-semibold text-slate-800">
                              {c.user?.name || c.user?.email || "User"}
                            </span>
                            <span className="text-[11px] text-slate-400">
                              {new Date(c.createdAt).toLocaleString()}
                            </span>
                          </div>

                          <div className="flex items-center gap-1">
                            {isAuthor && !isEditing && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCommentId(c.id);
                                  setEditingCommentText(c.content);
                                }}
                                className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                                title="Edit comment"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteComment(c.id)}
                                className="rounded p-1 text-slate-400 hover:bg-white hover:text-rose-600"
                                title="Delete comment"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {isEditing ? (
                          <div className="mt-2 flex gap-2">
                            <input
                              type="text"
                              value={editingCommentText}
                              onChange={(e) =>
                                setEditingCommentText(e.target.value)
                              }
                              className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => void handleSaveCommentEdit(c.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-medium text-white"
                            >
                              <Check className="h-3.5 w-3.5" />
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCommentId(null)}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <p className="mt-1.5 text-sm text-slate-700">
                            {c.content}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {activeTypers.length > 0 && (
                  <p className="mt-2 text-xs italic text-indigo-600">
                    {activeTypers
                      .map((u) => u.name || u.email)
                      .join(", ")}{" "}
                    {activeTypers.length === 1 ? "is" : "are"} typing...
                  </p>
                )}

                <form onSubmit={handleAddComment} className="mt-3 flex gap-2">
                  <input
                    type="text"
                    value={newComment}
                    onChange={(e) => handleCommentInput(e.target.value)}
                    placeholder="Write a comment..."
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Comment
                  </button>
                </form>
              </div>

              {/* Issue Activity Timeline */}
              {issue?.activities && issue.activities.length > 0 && (
                <div className="border-t border-slate-200 pt-5">
                  <h3 className="text-sm font-semibold text-slate-900">
                    History
                  </h3>
                  <div className="mt-2.5 space-y-2">
                    {issue.activities.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between text-xs text-slate-500"
                      >
                        <span>{formatActivityMessage(a)}</span>
                        <span className="shrink-0 text-[11px] text-slate-400">
                          {new Date(a.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
```

---

## 6. Pages & Routing

### EDIT: `apps/frontend/src/pages/AuthPage.tsx`

**Why:** Replaces the basic v1 email/password form with the complete Pro-SaaS auth experience:
- Sign In (redirecting automatically to OTP verification if backend returns `403 needsVerification: true`)
- Sign Up (with optional name) ➔ 6-digit OTP verification + Resend OTP
- Forgot Password ➔ Reset Password with 6-digit OTP
- Google Sign-In (`POST /auth/google`) when `VITE_GOOGLE_CLIENT_ID` is configured
- Preserves `?redirect=` query param for seamless invitation links (`/invite?token=...`).

```tsx
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Kanban, KeyRound, MailCheck } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { ApiError } from "../lib/api";

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (res: { credential?: string }) => void;
          }) => void;
          renderButton: (
            el: HTMLElement,
            options: Record<string, unknown>
          ) => void;
        };
      };
    };
  }
}

type AuthStep = "signin" | "signup" | "verify-otp" | "forgot" | "reset";

export default function AuthPage({ mode }: { mode: "signin" | "signup" | "forgot" }) {
  const {
    signin,
    signup,
    verifyOtp,
    resendOtp,
    googleSignin,
    forgotPassword,
    resetPassword,
  } = useAuth();

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTo = searchParams.get("redirect") || "/orgs";

  const [step, setStep] = useState<AuthStep>(mode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const googleBtnRef = useRef<HTMLDivElement | null>(null);
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";

  useEffect(() => {
    setStep(mode);
    setError(null);
    setNotice(null);
  }, [mode]);

  // Render Google Sign-In button when GSI script + client ID are ready
  useEffect(() => {
    if (!googleClientId || (step !== "signin" && step !== "signup")) return;
    if (!googleBtnRef.current || !window.google?.accounts?.id) return;

    window.google.accounts.id.initialize({
      client_id: googleClientId,
      callback: (response) => {
        if (!response.credential) return;
        setLoading(true);
        setError(null);
        googleSignin(response.credential)
          .then(() => navigate(redirectTo, { replace: true }))
          .catch((err) =>
            setError(err instanceof Error ? err.message : "Google sign in failed")
          )
          .finally(() => setLoading(false));
      },
    });

    googleBtnRef.current.innerHTML = "";
    window.google.accounts.id.renderButton(googleBtnRef.current, {
      theme: "outline",
      size: "large",
      width: 340,
      text: "continue_with",
    });
  }, [googleClientId, googleSignin, navigate, redirectTo, step]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);

    try {
      if (step === "signin") {
        await signin(email.trim(), password);
        navigate(redirectTo, { replace: true });
      } else if (step === "signup") {
        const res = await signup(email.trim(), password, name.trim() || undefined);
        setEmail(res.email);
        setNotice("We sent a 6-digit verification code to your email.");
        setStep("verify-otp");
      } else if (step === "verify-otp") {
        await verifyOtp(email.trim(), otp.trim());
        navigate(redirectTo, { replace: true });
      } else if (step === "forgot") {
        await forgotPassword(email.trim());
        setNotice("If an account exists, a 6-digit reset OTP has been sent.");
        setStep("reset");
      } else if (step === "reset") {
        await resetPassword(email.trim(), otp.trim(), password);
        setPassword("");
        setOtp("");
        setNotice("Password reset! Sign in with your new password.");
        setStep("signin");
      }
    } catch (err) {
      if (err instanceof ApiError && err.needsVerification) {
        if (err.email) setEmail(err.email);
        setNotice("Your email is not verified yet. Enter your OTP or resend.");
        setStep("verify-otp");
      } else {
        setError(err instanceof Error ? err.message : "Authentication failed");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setError(null);
    setNotice(null);
    try {
      await resendOtp(email.trim());
      setNotice("A fresh 6-digit OTP has been sent.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resend OTP");
    }
  };

  const redirectQuery =
    redirectTo !== "/orgs" ? `?redirect=${encodeURIComponent(redirectTo)}` : "";

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-indigo-50/40 to-slate-100 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-xl">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
            <Kanban className="h-5 w-5" />
          </span>
          <span className="text-xl font-bold tracking-tight text-slate-900">
            FlowBoard
          </span>
        </div>

        <h1 className="mt-5 text-2xl font-bold text-slate-900">
          {step === "signin" && "Welcome back"}
          {step === "signup" && "Create your workspace account"}
          {step === "verify-otp" && "Verify your email"}
          {step === "forgot" && "Reset your password"}
          {step === "reset" && "Choose a new password"}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          {step === "verify-otp"
            ? `Enter the 6-digit code sent to ${email}`
            : step === "forgot"
              ? "We'll email you a 6-digit reset OTP."
              : "Real-time collaborative Kanban for modern teams."}
        </p>

        {notice && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-xs text-indigo-800">
            <MailCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {step === "signup" && (
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Full Name (optional)
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Pratham Verma"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}

          {(step === "signin" || step === "signup" || step === "forgot") && (
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Email Address
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                required
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}

          {(step === "verify-otp" || step === "reset") && (
            <div>
              <label className="block text-xs font-medium text-slate-700">
                6-Digit OTP Code
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                placeholder="123456"
                required
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-center font-mono text-lg tracking-[0.4em] focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}

          {(step === "signin" || step === "signup" || step === "reset") && (
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-700">
                  {step === "reset" ? "New Password" : "Password"}
                </label>
                {step === "signin" && (
                  <button
                    type="button"
                    onClick={() => setStep("forgot")}
                    className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 6 characters"
                minLength={6}
                required
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
          >
            <KeyRound className="h-4 w-4" />
            {loading
              ? "Please wait..."
              : step === "signin"
                ? "Sign In"
                : step === "signup"
                  ? "Create Account"
                  : step === "verify-otp"
                    ? "Verify & Continue"
                    : step === "forgot"
                      ? "Send Reset OTP"
                      : "Reset Password"}
          </button>
        </form>

        {step === "verify-otp" && (
          <button
            type="button"
            onClick={() => void handleResend()}
            className="mt-3 w-full text-center text-xs font-medium text-indigo-600 hover:text-indigo-700"
          >
            Didn't receive a code? Resend OTP
          </button>
        )}

        {(step === "signin" || step === "signup") && googleClientId && (
          <>
            <div className="my-5 flex items-center gap-3">
              <div className="h-px flex-1 bg-slate-200" />
              <span className="text-xs text-slate-400">or</span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>
            <div ref={googleBtnRef} className="flex justify-center" />
          </>
        )}

        <p className="mt-6 text-center text-xs text-slate-500">
          {step === "signin" ? (
            <>
              Don't have an account?{" "}
              <Link
                to={`/signup${redirectQuery}`}
                className="font-semibold text-indigo-600 hover:text-indigo-700"
              >
                Sign up
              </Link>
            </>
          ) : (
            <>
              Already verified?{" "}
              <Link
                to={`/signin${redirectQuery}`}
                className="font-semibold text-indigo-600 hover:text-indigo-700"
              >
                Sign in
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
```

---

### CREATE: `apps/frontend/src/pages/InvitePage.tsx`

**Why:** Handles tokenized workspace invitations (`FRONTEND_URL/invite?token=...` emailed by `POST /invite`). If the user isn't logged in, guides them to Sign In / Sign Up with `?redirect=/invite?token=...` preserved.

```tsx
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, MailPlus } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiFetch } from "../lib/api";

export default function InvitePage() {
  const { token: authToken, user } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const inviteToken = searchParams.get("token") || "";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const redirectParam = encodeURIComponent(`/invite?token=${inviteToken}`);

  const handleAccept = async () => {
    if (!inviteToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ membership: { orgId: string } }>("/accept", {
        method: "POST",
        body: JSON.stringify({ token: inviteToken }),
      });
      navigate(`/orgs/${res.membership.orgId}/boards`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to accept invite");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xl">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
          <MailPlus className="h-6 w-6" />
        </div>

        <h1 className="mt-4 text-xl font-bold text-slate-900">
          Workspace Invitation
        </h1>

        {!inviteToken ? (
          <p className="mt-2 text-sm text-rose-600">
            Missing invitation token in URL.
          </p>
        ) : !authToken ? (
          <>
            <p className="mt-2 text-sm text-slate-600">
              Sign in or create an account matching the invited email address to
              join this FlowBoard organization.
            </p>
            <div className="mt-6 flex flex-col gap-2.5">
              <Link
                to={`/signin?redirect=${redirectParam}`}
                className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Sign In to Accept
              </Link>
              <Link
                to={`/signup?redirect=${redirectParam}`}
                className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Create Account
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="mt-2 text-sm text-slate-600">
              Signed in as{" "}
              <span className="font-semibold text-slate-900">{user?.email}</span>.
            </p>

            {error && (
              <div className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={loading}
              onClick={() => void handleAccept()}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {loading ? "Joining workspace..." : "Accept & Join Workspace"}
            </button>

            <Link
              to="/orgs"
              className="mt-4 inline-block text-xs text-slate-500 hover:text-slate-700"
            >
              Back to my organizations
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
```

---

### EDIT: `apps/frontend/src/pages/OrganizationPage.tsx`

**Why:** Upgrades workspaces page with Phase 3 Team Collaboration: create/delete organizations, view team members (`GET /organization/:orgId/members`), promote/demote roles (`PATCH /membership/role`), transfer ownership, remove/leave member, send tokenized email invites (`POST /invite`), and view/revoke pending invites (`GET /invitations`, `DELETE /invite/:inviteId`).

```tsx
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Building2,
  Crown,
  Mail,
  Plus,
  ShieldCheck,
  Trash2,
  UserMinus,
  Users,
} from "lucide-react";
import Navbar, { UserAvatar } from "../components/Navbar";
import { useAuth } from "../context/AuthContext";
import { apiFetch } from "../lib/api";
import type { Invitation, Organization, OrgMember, Role } from "../types";

export default function OrganizationPage() {
  const { user } = useAuth();
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Create org form
  const [orgName, setOrgName] = useState("");
  const [orgDesc, setOrgDesc] = useState("");

  // Selected org for Team & Invites drawer/panel
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"ADMIN" | "MEMBER">("MEMBER");

  const loadOrgs = useCallback(async () => {
    try {
      const data = await apiFetch<{ organizations: Organization[] }>(
        "/organizations"
      );
      setOrgs(data.organizations);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load organizations");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrgs();
  }, [loadOrgs]);

  const loadTeamDetails = useCallback(async (org: Organization) => {
    setSelectedOrg(org);
    setError(null);
    try {
      const membersRes = await apiFetch<{ members: OrgMember[] }>(
        `/organization/${org.id}/members`
      );
      setMembers(membersRes.members);

      if (org.role === "OWNER" || org.role === "ADMIN") {
        const invRes = await apiFetch<{ invitations: Invitation[] }>(
          `/invitations?orgId=${org.id}`
        );
        setInvitations(invRes.invitations);
      } else {
        setInvitations([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load team details");
    }
  }, []);

  const handleCreateOrg = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgName.trim()) return;
    setError(null);
    try {
      await apiFetch("/organization", {
        method: "POST",
        body: JSON.stringify({
          name: orgName.trim(),
          ...(orgDesc.trim() ? { description: orgDesc.trim() } : {}),
        }),
      });
      setOrgName("");
      setOrgDesc("");
      setToast("Workspace created.");
      await loadOrgs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create workspace");
    }
  };

  const handleDeleteOrg = async (orgId: string) => {
    try {
      await apiFetch("/organization", {
        method: "DELETE",
        body: JSON.stringify({ orgId }),
      });
      if (selectedOrg?.id === orgId) setSelectedOrg(null);
      await loadOrgs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete workspace");
    }
  };

  const handleSendInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedOrg || !inviteEmail.trim()) return;
    setError(null);
    try {
      await apiFetch("/invite", {
        method: "POST",
        body: JSON.stringify({
          orgId: selectedOrg.id,
          email: inviteEmail.trim(),
          role: inviteRole,
        }),
      });
      setInviteEmail("");
      setToast(`Invitation email sent to ${inviteEmail.trim()}`);
      await loadTeamDetails(selectedOrg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send invitation");
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!selectedOrg) return;
    try {
      await apiFetch(`/invite/${inviteId}`, { method: "DELETE" });
      await loadTeamDetails(selectedOrg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke invite");
    }
  };

  const handleRoleChange = async (targetUserId: string, role: "ADMIN" | "MEMBER") => {
    if (!selectedOrg) return;
    try {
      await apiFetch("/membership/role", {
        method: "PATCH",
        body: JSON.stringify({ orgId: selectedOrg.id, userId: targetUserId, role }),
      });
      await loadTeamDetails(selectedOrg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update role");
    }
  };

  const handleTransferOwnership = async (newOwnerId: string) => {
    if (!selectedOrg) return;
    try {
      await apiFetch("/organization/transfer-ownership", {
        method: "POST",
        body: JSON.stringify({ orgId: selectedOrg.id, newOwnerId }),
      });
      setToast("Ownership transferred.");
      await loadOrgs();
      await loadTeamDetails({ ...selectedOrg, role: "ADMIN" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Transfer failed");
    }
  };

  const handleRemoveMember = async (targetUserId: string) => {
    if (!selectedOrg) return;
    try {
      await apiFetch("/membership", {
        method: "DELETE",
        body: JSON.stringify({ orgId: selectedOrg.id, userId: targetUserId }),
      });
      if (targetUserId === user?.id) {
        setSelectedOrg(null);
        await loadOrgs();
      } else {
        await loadTeamDetails(selectedOrg);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove member");
    }
  };

  const roleBadgeColor = (role: Role) => {
    if (role === "OWNER") return "bg-amber-100 text-amber-800";
    if (role === "ADMIN") return "bg-indigo-100 text-indigo-800";
    return "bg-slate-100 text-slate-700";
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar subtitle="Workspaces" />

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              Your Organizations
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Create workspaces, manage team roles, and open project boards.
            </p>
          </div>
        </div>

        {toast && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
            {toast}
          </div>
        )}
        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        )}

        {/* Create Organization Bar */}
        <form
          onSubmit={handleCreateOrg}
          className="mt-6 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row"
        >
          <input
            type="text"
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            placeholder="New organization name (e.g. Acme Engineering)"
            required
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
          <input
            type="text"
            value={orgDesc}
            onChange={(e) => setOrgDesc(e.target.value)}
            placeholder="Short description (optional)"
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            Create Workspace
          </button>
        </form>

        <div className="mt-8 grid gap-6 lg:grid-cols-12">
          {/* Organizations List */}
          <div className={`${selectedOrg ? "lg:col-span-6" : "lg:col-span-12"} space-y-4`}>
            {loading ? (
              <p className="text-sm text-slate-500">Loading workspaces...</p>
            ) : orgs.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
                <Building2 className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-2 text-sm font-medium text-slate-700">
                  No organizations yet
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Create your first workspace above or accept an email invite.
                </p>
              </div>
            ) : (
              <div
                className={`grid gap-4 ${
                  selectedOrg ? "grid-cols-1" : "sm:grid-cols-2 lg:grid-cols-3"
                }`}
              >
                {orgs.map((org) => (
                  <div
                    key={org.id}
                    className={`flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-xs transition ${
                      selectedOrg?.id === org.id
                        ? "border-indigo-500 ring-2 ring-indigo-100"
                        : "border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="text-base font-semibold text-slate-900">
                          {org.name}
                        </h2>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${roleBadgeColor(
                            org.role
                          )}`}
                        >
                          {org.role}
                        </span>
                      </div>
                      {org.description && (
                        <p className="mt-1 text-xs text-slate-500">
                          {org.description}
                        </p>
                      )}
                      <div className="mt-3 flex items-center gap-4 text-xs text-slate-500">
                        <span>{org._count?.boards ?? 0} boards</span>
                        <span>{org._count?.memberships ?? 1} members</span>
                      </div>
                    </div>

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void loadTeamDetails(org)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Users className="h-3.5 w-3.5" />
                          Team
                        </button>
                        {org.role === "OWNER" && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteOrg(org.id)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            title="Delete Organization"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <Link
                        to={`/orgs/${org.id}/boards`}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Open Boards
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Team & Invitations Management Panel */}
          {selectedOrg && (
            <div className="lg:col-span-6">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-6">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      {selectedOrg.name} — Team
                    </h2>
                    <p className="text-xs text-slate-500">
                      Manage members and tokenized email invitations.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedOrg(null)}
                    className="text-xs text-slate-400 hover:text-slate-700"
                  >
                    Close
                  </button>
                </div>

                {/* Invite Form (OWNER / ADMIN) */}
                {(selectedOrg.role === "OWNER" ||
                  selectedOrg.role === "ADMIN") && (
                  <form onSubmit={handleSendInvite} className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Invite Teammate via Email
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="email"
                        value={inviteEmail}
                        onChange={(e) => setInviteEmail(e.target.value)}
                        placeholder="teammate@company.com"
                        required
                        className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
                      />
                      <select
                        value={inviteRole}
                        onChange={(e) =>
                          setInviteRole(e.target.value as "ADMIN" | "MEMBER")
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
                      >
                        <option value="MEMBER">MEMBER</option>
                        <option value="ADMIN">ADMIN</option>
                      </select>
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        <Mail className="h-3.5 w-3.5" />
                        Invite
                      </button>
                    </div>
                  </form>
                )}

                {/* Pending Invitations */}
                {invitations.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                      Pending Invitations
                    </h3>
                    <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                      {invitations.map((inv) => (
                        <div
                          key={inv.id}
                          className="flex items-center justify-between px-3 py-2 text-xs"
                        >
                          <div>
                            <p className="font-medium text-slate-800">
                              {inv.email}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              Role: {inv.role} • Expires{" "}
                              {new Date(inv.expiresAt).toLocaleDateString()}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRevokeInvite(inv.id)}
                            className="rounded-md px-2 py-1 text-rose-600 hover:bg-rose-50"
                          >
                            Revoke
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Active Members */}
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                    Members ({members.length})
                  </h3>
                  <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {members.map((m) => {
                      const isSelf = m.userId === user?.id;
                      const isOwner = selectedOrg.role === "OWNER";
                      const canRemove =
                        (isSelf && m.role !== "OWNER") ||
                        (isOwner && !isSelf) ||
                        (selectedOrg.role === "ADMIN" && m.role === "MEMBER");

                      return (
                        <div
                          key={m.membershipId}
                          className="flex items-center justify-between gap-2 px-3 py-2.5"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <UserAvatar
                              name={m.name}
                              email={m.email}
                              avatarUrl={m.avatarUrl}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-slate-900">
                                {m.name || m.email}{" "}
                                {isSelf && (
                                  <span className="text-slate-400">(you)</span>
                                )}
                              </p>
                              <p className="truncate text-[11px] text-slate-500">
                                {m.email}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {isOwner && m.role !== "OWNER" ? (
                              <>
                                <select
                                  value={m.role}
                                  onChange={(e) =>
                                    void handleRoleChange(
                                      m.userId,
                                      e.target.value as "ADMIN" | "MEMBER"
                                    )
                                  }
                                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium"
                                >
                                  <option value="MEMBER">MEMBER</option>
                                  <option value="ADMIN">ADMIN</option>
                                </select>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleTransferOwnership(m.userId)
                                  }
                                  className="rounded p-1 text-amber-600 hover:bg-amber-50"
                                  title="Transfer Ownership"
                                >
                                  <Crown className="h-3.5 w-3.5" />
                                </button>
                              </>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${roleBadgeColor(
                                  m.role
                                )}`}
                              >
                                <ShieldCheck className="h-3 w-3" />
                                {m.role}
                              </span>
                            )}

                            {canRemove && (
                              <button
                                type="button"
                                onClick={() => void handleRemoveMember(m.userId)}
                                className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                title={isSelf ? "Leave org" : "Remove member"}
                              >
                                <UserMinus className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
```

---

### EDIT: `apps/frontend/src/pages/BoardsPage.tsx`

**Why:** Lists boards in an organization, supports creating/deleting boards, and adds a clean **Organization Labels** manager (`GET /labels`, `POST /label`, `DELETE /label/:labelId`).

```tsx
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, FolderKanban, Plus, Tag, Trash2 } from "lucide-react";
import Navbar from "../components/Navbar";
import { apiFetch } from "../lib/api";
import type { Board, Label } from "../types";

const PRESET_COLORS = [
  "#6366f1",
  "#ef4444",
  "#f59e0b",
  "#10b981",
  "#0ea5e9",
  "#ec4899",
];

export default function BoardsPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [boards, setBoards] = useState<Board[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [boardTitle, setBoardTitle] = useState("");
  const [labelName, setLabelName] = useState("");
  const [labelColor, setLabelColor] = useState("#6366f1");

  const loadData = useCallback(async () => {
    if (!orgId) return;
    try {
      const [boardsRes, labelsRes] = await Promise.all([
        apiFetch<{ boards: Board[] }>(`/boards?orgId=${orgId}`),
        apiFetch<{ labels: Label[] }>(`/labels?orgId=${orgId}`),
      ]);
      setBoards(boardsRes.boards);
      setLabels(labelsRes.labels);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load boards");
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateBoard = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgId || !boardTitle.trim()) return;
    setError(null);
    try {
      await apiFetch("/board", {
        method: "POST",
        body: JSON.stringify({ title: boardTitle.trim(), orgId }),
      });
      setBoardTitle("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create board");
    }
  };

  const handleDeleteBoard = async (boardId: string) => {
    try {
      await apiFetch("/board", {
        method: "DELETE",
        body: JSON.stringify({ boardId }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete board");
    }
  };

  const handleCreateLabel = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgId || !labelName.trim()) return;
    setError(null);
    try {
      await apiFetch("/label", {
        method: "POST",
        body: JSON.stringify({
          orgId,
          name: labelName.trim(),
          color: labelColor,
        }),
      });
      setLabelName("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create label");
    }
  };

  const handleDeleteLabel = async (labelId: string) => {
    try {
      await apiFetch(`/label/${labelId}`, { method: "DELETE" });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete label");
    }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar subtitle="Boards" />

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <Link
          to="/orgs"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Organizations
        </Link>

        <div className="mt-4 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <h1 className="text-2xl font-bold text-slate-900">Project Boards</h1>

          <form onSubmit={handleCreateBoard} className="flex gap-2">
            <input
              type="text"
              value={boardTitle}
              onChange={(e) => setBoardTitle(e.target.value)}
              placeholder="New board title..."
              required
              className="w-56 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" />
              New Board
            </button>
          </form>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        )}

        {/* Boards Grid */}
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {loading ? (
            <p className="text-sm text-slate-500">Loading boards...</p>
          ) : boards.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
              <FolderKanban className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-700">
                No boards yet
              </p>
            </div>
          ) : (
            boards.map((b) => {
              const totalIssues = b.sections.reduce(
                (acc, s) => acc + s.issues.length,
                0
              );
              return (
                <div
                  key={b.id}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-indigo-300"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        to={`/orgs/${orgId}/boards/${b.id}`}
                        className="text-base font-semibold text-slate-900 hover:text-indigo-600"
                      >
                        {b.title}
                      </Link>
                      <button
                        type="button"
                        onClick={() => void handleDeleteBoard(b.id)}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="Delete board"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="mt-2 text-xs text-slate-500">
                      {b.sections.length} columns • {totalIssues} issues
                    </p>
                  </div>

                  <Link
                    to={`/orgs/${orgId}/boards/${b.id}`}
                    className="mt-5 inline-flex items-center justify-center rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Open Kanban Board
                  </Link>
                </div>
              );
            })
          )}
        </div>

        {/* Organization Labels Manager */}
        <section className="mt-10 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Organization Labels
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Create shared tags (`Bug`, `Feature`, `Backend`) usable on any board
            in this organization.
          </p>

          <form
            onSubmit={handleCreateLabel}
            className="mt-4 flex flex-wrap items-center gap-3"
          >
            <input
              type="text"
              value={labelName}
              onChange={(e) => setLabelName(e.target.value)}
              placeholder="Label name (e.g. Bug)"
              required
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex items-center gap-1.5">
              {PRESET_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setLabelColor(hex)}
                  className={`h-6 w-6 rounded-full border-2 transition ${
                    labelColor === hex ? "border-slate-900 scale-110" : "border-transparent"
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Add Label
            </button>
          </form>

          <div className="mt-4 flex flex-wrap gap-2">
            {labels.map((lbl) => (
              <span
                key={lbl.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700"
              >
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: lbl.color }}
                />
                {lbl.name}
                <button
                  type="button"
                  onClick={() => void handleDeleteLabel(lbl.id)}
                  className="ml-1 text-slate-400 hover:text-rose-600"
                  title="Delete label (Admin/Owner)"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
```

---

### EDIT: `apps/frontend/src/pages/BoardPage.tsx`

**Why:** The centerpiece Pro-SaaS Kanban board:
- Server-filtered `GET /boards` (`search`, `priority`, `assigneeId`, `labelId`).
- Rich Presence Avatar stack (`onlineUsers`) + WS status indicator.
- Native HTML5 drag-and-drop for **cards** (`PUT /issue/move` with `prevIssueId`/`nextIssueId`) and **columns** (`PUT /section/reorder` with `prevSectionId`/`nextSectionId`).
- Ephemeral `issue:dragging` badges on cards while teammates drag them, cleared automatically on `isDragging: false` or `user_left`.
- Listen-only sync to all Phase 5 backend WS pushes (`board:updated`, `section:*`, `issue:*`, `comment:*`).

```tsx
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Calendar,
  History,
  MessageSquare,
  Plus,
  Search,
  Trash2,
  Wifi,
} from "lucide-react";
import ActivityDrawer from "../components/ActivityDrawer";
import IssueModal from "../components/IssueModal";
import Navbar, { UserAvatar } from "../components/Navbar";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import { apiFetch } from "../lib/api";
import type {
  Board,
  Issue,
  Label,
  OrgMember,
  PresenceUser,
  Priority,
  Section,
} from "../types";

const PRIORITY_BADGE: Record<Priority, string> = {
  LOW: "bg-slate-100 text-slate-600",
  MEDIUM: "bg-sky-100 text-sky-700",
  HIGH: "bg-amber-100 text-amber-800",
  URGENT: "bg-rose-100 text-rose-700",
};

export default function BoardPage() {
  const { orgId, boardId } = useParams<{ orgId: string; boardId: string }>();
  const { user } = useAuth();
  const {
    wsStatus,
    onlineUsers,
    joinBoard,
    leaveBoard,
    emitDragging,
    subscribe,
  } = useRealtime();

  const [board, setBoard] = useState<Board | null>(null);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [filterPriority, setFilterPriority] = useState("");
  const [filterAssigneeId, setFilterAssigneeId] = useState("");
  const [filterLabelId, setFilterLabelId] = useState("");

  // UI state
  const [newSectionTitle, setNewSectionTitle] = useState("");
  const [newIssueTitles, setNewIssueTitles] = useState<Record<string, string>>({});
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [activityOpen, setActivityOpen] = useState(false);

  // Drag state
  const [draggedIssueId, setDraggedIssueId] = useState<string | null>(null);
  const [draggedSectionId, setDraggedSectionId] = useState<string | null>(null);
  const [peerDragging, setPeerDragging] = useState<
    Record<string, PresenceUser>
  >({});

  const loadBoard = useCallback(async () => {
    if (!orgId || !boardId) return;
    try {
      const params = new URLSearchParams({ orgId });
      if (search.trim()) params.set("search", search.trim());
      if (filterPriority) params.set("priority", filterPriority);
      if (filterAssigneeId) params.set("assigneeId", filterAssigneeId);
      if (filterLabelId) params.set("labelId", filterLabelId);

      const data = await apiFetch<{ boards: Board[] }>(
        `/boards?${params.toString()}`
      );
      const found = data.boards.find((b) => b.id === boardId) || null;
      setBoard(found);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load board");
    } finally {
      setLoading(false);
    }
  }, [boardId, filterAssigneeId, filterLabelId, filterPriority, orgId, search]);

  // Load org metadata (members & labels) once
  useEffect(() => {
    if (!orgId) return;
    Promise.all([
      apiFetch<{ members: OrgMember[] }>(`/organization/${orgId}/members`),
      apiFetch<{ labels: Label[] }>(`/labels?orgId=${orgId}`),
    ])
      .then(([mRes, lRes]) => {
        setMembers(mRes.members);
        setLabels(lRes.labels);
      })
      .catch(() => {});
  }, [orgId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadBoard();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadBoard]);

  // Join WS board room and react to server-authoritative pushes
  useEffect(() => {
    if (!boardId) return;
    joinBoard(boardId);

    const unsubscribe = subscribe((msg) => {
      if (msg.type === "user_left") {
        setPeerDragging((prev) => {
          const next: Record<string, PresenceUser> = {};
          for (const [issId, u] of Object.entries(prev)) {
            if (u.id !== msg.userId) next[issId] = u;
          }
          return next;
        });
        return;
      }

      if (msg.type === "issue:dragging" && msg.boardId === boardId) {
        setPeerDragging((prev) => {
          const next = { ...prev };
          if (msg.isDragging) {
            next[msg.issueId] = msg.user;
          } else {
            delete next[msg.issueId];
          }
          return next;
        });
        return;
      }

      if ("boardId" in msg && msg.boardId === boardId) {
        void loadBoard();
      }
    });

    return () => {
      unsubscribe();
      leaveBoard(boardId);
    };
  }, [boardId, joinBoard, leaveBoard, loadBoard, subscribe]);

  const handleAddSection = async (e: FormEvent) => {
    e.preventDefault();
    if (!boardId || !newSectionTitle.trim()) return;
    try {
      await apiFetch("/section", {
        method: "POST",
        body: JSON.stringify({ title: newSectionTitle.trim(), boardId }),
      });
      setNewSectionTitle("");
      await loadBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add column");
    }
  };

  const handleDeleteSection = async (sectionId: string) => {
    try {
      await apiFetch("/section", {
        method: "DELETE",
        body: JSON.stringify({ sectionId }),
      });
      await loadBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete column");
    }
  };

  const handleAddIssue = async (e: FormEvent, sectionId: string) => {
    e.preventDefault();
    const title = (newIssueTitles[sectionId] || "").trim();
    if (!boardId || !title) return;
    try {
      await apiFetch("/issue", {
        method: "POST",
        body: JSON.stringify({ title, boardId, sectionId }),
      });
      setNewIssueTitles((prev) => ({ ...prev, [sectionId]: "" }));
      await loadBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create issue");
    }
  };

  // Drag-and-drop card placement
  const handleDropIssue = async (
    toSection: Section,
    targetIndex?: number
  ) => {
    if (!draggedIssueId || !board) return;
    const issueId = draggedIssueId;
    setDraggedIssueId(null);
    emitDragging(board.id, issueId, false);

    const siblings = toSection.issues.filter((i) => i.id !== issueId);
    const insertAt =
      targetIndex === undefined
        ? siblings.length
        : Math.min(targetIndex, siblings.length);

    const prevIssueId = insertAt > 0 ? siblings[insertAt - 1]?.id ?? null : null;
    const nextIssueId =
      insertAt < siblings.length ? siblings[insertAt]?.id ?? null : null;

    try {
      await apiFetch("/issue/move", {
        method: "PUT",
        body: JSON.stringify({
          issueId,
          toSectionId: toSection.id,
          prevIssueId,
          nextIssueId,
        }),
      });
      await loadBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to move issue");
    }
  };

  // Drag-and-drop column reordering
  const handleDropSection = async (targetIndex: number) => {
    if (!draggedSectionId || !board) return;
    const sectionId = draggedSectionId;
    setDraggedSectionId(null);

    const siblings = board.sections.filter((s) => s.id !== sectionId);
    const prevSectionId =
      targetIndex > 0 ? siblings[targetIndex - 1]?.id ?? null : null;
    const nextSectionId =
      targetIndex < siblings.length ? siblings[targetIndex]?.id ?? null : null;

    try {
      await apiFetch("/section/reorder", {
        method: "PUT",
        body: JSON.stringify({ sectionId, prevSectionId, nextSectionId }),
      });
      await loadBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reorder column");
    }
  };

  const currentMemberRole = members.find((m) => m.userId === user?.id)?.role;
  const canAdmin =
    currentMemberRole === "OWNER" || currentMemberRole === "ADMIN";

  return (
    <div className="flex min-h-screen flex-col bg-slate-100">
      <Navbar subtitle={board?.title || "Board"} />

      {/* Sub-header: Presence, Filters, Activity */}
      <div className="border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              to={`/orgs/${orgId}/boards`}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Boards
            </Link>
            <span className="text-slate-300">|</span>
            <h1 className="text-base font-bold text-slate-900">
              {board?.title || "Loading..."}
            </h1>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                wsStatus === "connected"
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-amber-50 text-amber-700"
              }`}
            >
              <Wifi className="h-3 w-3" />
              {wsStatus === "connected" ? "Live" : wsStatus}
            </span>
          </div>

          <div className="flex items-center gap-3">
            {/* Rich Presence Avatar Stack */}
            <div className="flex items-center -space-x-2">
              {onlineUsers.map((u) => (
                <div key={u.id} title={`${u.name || u.email} (online)`}>
                  <UserAvatar
                    name={u.name}
                    email={u.email}
                    avatarUrl={u.avatarUrl}
                    size="sm"
                  />
                </div>
              ))}
            </div>

            {boardId && (
              <button
                type="button"
                onClick={() => setActivityOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <History className="h-3.5 w-3.5" />
                Activity
              </button>
            )}
          </div>
        </div>

        {/* Search & Filters */}
        <div className="mx-auto mt-3 flex max-w-7xl flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-48 max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search issues..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={filterPriority}
            onChange={(e) => setFilterPriority(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
          >
            <option value="">All Priorities</option>
            <option value="URGENT">URGENT</option>
            <option value="HIGH">HIGH</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="LOW">LOW</option>
          </select>

          <select
            value={filterAssigneeId}
            onChange={(e) => setFilterAssigneeId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
          >
            <option value="">All Assignees</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name || m.email}
              </option>
            ))}
          </select>

          <select
            value={filterLabelId}
            onChange={(e) => setFilterLabelId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
          >
            <option value="">All Labels</option>
            {labels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>

          {(search || filterPriority || filterAssigneeId || filterLabelId) && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilterPriority("");
                setFilterAssigneeId("");
                setFilterLabelId("");
              }}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="mx-auto mt-3 w-full max-w-7xl px-4">
          <div className="rounded-xl bg-rose-50 px-4 py-2 text-xs text-rose-700">
            {error}
          </div>
        </div>
      )}

      {/* Kanban Columns */}
      <div className="flex flex-1 gap-4 overflow-x-auto p-4 sm:p-6">
        {loading ? (
          <p className="text-sm text-slate-500">Loading board...</p>
        ) : (
          board?.sections.map((section, colIdx) => (
            <div
              key={section.id}
              draggable
              onDragStart={() => setDraggedSectionId(section.id)}
              onDragEnd={() => setDraggedSectionId(null)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (draggedSectionId && draggedSectionId !== section.id) {
                  void handleDropSection(colIdx);
                } else if (draggedIssueId) {
                  void handleDropIssue(section);
                }
              }}
              className="flex w-80 shrink-0 flex-col rounded-2xl border border-slate-200/80 bg-slate-200/60 p-3"
            >
              <div className="mb-3 flex items-center justify-between px-1 cursor-grab">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-800">
                    {section.title}
                  </h2>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                    {section.issues.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteSection(section.id)}
                  className="rounded p-1 text-slate-400 hover:bg-white hover:text-rose-600"
                  title="Delete column"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Cards */}
              <div className="flex-1 space-y-2.5 overflow-y-auto">
                {section.issues.map((issue: Issue, cardIdx) => {
                  const dragger = peerDragging[issue.id];
                  const isOverdue =
                    issue.dueDate && new Date(issue.dueDate) < new Date();

                  return (
                    <div
                      key={issue.id}
                      draggable
                      onDragStart={(e) => {
                        e.stopPropagation();
                        setDraggedIssueId(issue.id);
                        emitDragging(board.id, issue.id, true);
                      }}
                      onDragEnd={() => {
                        setDraggedIssueId(null);
                        emitDragging(board.id, issue.id, false);
                      }}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (draggedIssueId) {
                          void handleDropIssue(section, cardIdx);
                        }
                      }}
                      onClick={() => setSelectedIssueId(issue.id)}
                      className="cursor-pointer rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs transition hover:border-indigo-300 hover:shadow-sm"
                    >
                      {dragger && (
                        <div className="mb-2 inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700 animate-pulse">
                          {dragger.name || dragger.email} is moving...
                        </div>
                      )}

                      {/* Labels */}
                      {issue.labels && issue.labels.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-1">
                          {issue.labels.map((entry) => (
                            <span
                              key={entry.labelId}
                              className="rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"
                              style={{ backgroundColor: entry.label.color }}
                            >
                              {entry.label.name}
                            </span>
                          ))}
                        </div>
                      )}

                      <p className="text-sm font-medium text-slate-900">
                        {issue.title}
                      </p>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                              PRIORITY_BADGE[issue.priority]
                            }`}
                          >
                            {issue.priority}
                          </span>
                          {issue.dueDate && (
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] ${
                                isOverdue ? "font-semibold text-rose-600" : "text-slate-400"
                              }`}
                            >
                              <Calendar className="h-3 w-3" />
                              {new Date(issue.dueDate).toLocaleDateString()}
                            </span>
                          )}
                          {(issue._count?.comments ?? 0) > 0 && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                              <MessageSquare className="h-3 w-3" />
                              {issue._count?.comments}
                            </span>
                          )}
                        </div>

                        {issue.assignee && (
                          <div
                            title={`Assigned to ${issue.assignee.name || issue.assignee.email}`}
                          >
                            <UserAvatar
                              name={issue.assignee.name}
                              email={issue.assignee.email}
                              avatarUrl={issue.assignee.avatarUrl}
                              size="xs"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add Card Input */}
              <form
                onSubmit={(e) => void handleAddIssue(e, section.id)}
                className="mt-3 flex gap-1.5"
              >
                <input
                  type="text"
                  value={newIssueTitles[section.id] || ""}
                  onChange={(e) =>
                    setNewIssueTitles((prev) => ({
                      ...prev,
                      [section.id]: e.target.value,
                    }))
                  }
                  placeholder="+ Add issue..."
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Add
                </button>
              </form>
            </div>
          ))
        )}

        {/* Add Column Card */}
        <form
          onSubmit={handleAddSection}
          className="flex h-fit w-72 shrink-0 flex-col gap-2 rounded-2xl border border-dashed border-slate-300 bg-white/60 p-3"
        >
          <input
            type="text"
            value={newSectionTitle}
            onChange={(e) => setNewSectionTitle(e.target.value)}
            placeholder="New column title..."
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Column
          </button>
        </form>
      </div>

      {selectedIssueId && boardId && (
        <IssueModal
          issueId={selectedIssueId}
          boardId={boardId}
          members={members}
          orgLabels={labels}
          canAdminDeleteComment={canAdmin}
          onClose={() => setSelectedIssueId(null)}
          onChanged={() => void loadBoard()}
        />
      )}

      {activityOpen && boardId && (
        <ActivityDrawer
          boardId={boardId}
          onClose={() => setActivityOpen(false)}
        />
      )}
    </div>
  );
}
```

---

### EDIT: `apps/frontend/src/App.tsx`

**Why:** Mounts `<RealtimeProvider>` inside `<AuthProvider>`, adds `/invite` and `/forgot-password` routes, and preserves `?redirect=` when sending unauthenticated visitors to `/signin`.

```tsx
import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { RealtimeProvider } from "./context/RealtimeContext";
import AuthPage from "./pages/AuthPage";
import BoardPage from "./pages/BoardPage";
import BoardsPage from "./pages/BoardsPage";
import InvitePage from "./pages/InvitePage";
import OrganizationPage from "./pages/OrganizationPage";

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const location = useLocation();

  if (!token) {
    const redirect = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/signin?redirect=${redirect}`} replace />;
  }
  return <>{children}</>;
}

function PublicOnlyRoute({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  if (token) {
    return <Navigate to="/orgs" replace />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route
        path="/signin"
        element={
          <PublicOnlyRoute>
            <AuthPage mode="signin" />
          </PublicOnlyRoute>
        }
      />
      <Route
        path="/signup"
        element={
          <PublicOnlyRoute>
            <AuthPage mode="signup" />
          </PublicOnlyRoute>
        }
      />
      <Route
        path="/forgot-password"
        element={
          <PublicOnlyRoute>
            <AuthPage mode="forgot" />
          </PublicOnlyRoute>
        }
      />
      {/* Accessible both logged-in and logged-out */}
      <Route path="/invite" element={<InvitePage />} />
      <Route
        path="/orgs"
        element={
          <ProtectedRoute>
            <OrganizationPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/orgs/:orgId/boards"
        element={
          <ProtectedRoute>
            <BoardsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/orgs/:orgId/boards/:boardId"
        element={
          <ProtectedRoute>
            <BoardPage />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<Navigate to="/orgs" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <RealtimeProvider>
        <AppRoutes />
      </RealtimeProvider>
    </AuthProvider>
  );
}
```

> **Important (`apps/frontend/src/main.tsx`):** `<AuthProvider>` currently wraps `<App />` in `main.tsx`. Remove `<AuthProvider>` from `main.tsx` so it only renders `<BrowserRouter><App /></BrowserRouter>` (otherwise `AuthProvider` mounts twice):
> ```tsx
> ReactDOM.createRoot(document.getElementById("root")!).render(
>   <React.StrictMode>
>     <BrowserRouter>
>       <App />
>     </BrowserRouter>
>   </React.StrictMode>
> );
> ```

---

## 7. Verification Checklist

1. **Install `lucide-react` & check TypeScript build:**
   ```powershell
   bun --cwd apps/frontend add lucide-react
   bun --cwd apps/frontend run build
   ```
2. **Start all 3 apps:**
   - `apps/backend` (`:3001`)
   - `apps/websockets` (`:3002`)
   - `apps/frontend` (`:5173`)
3. **End-to-End Check:**
   - Sign up ➔ verify 6-digit OTP ➔ welcome email arrives ➔ profile name/avatar updates in Navbar.
   - Create org ➔ create label ➔ invite second account ➔ accept via `/invite?token=...` ➔ check Team members & role toggle.
   - Open same board in two browsers ➔ confirm rich presence avatars, drag-and-drop card persistence, live `"is moving..."` & `"is typing..."` indicators, and live Notification Bell update when assigning an issue.
