# FlowBoard: Complete Frontend Architecture & Implementation Guide

> **Purpose of this document:** Complete architecture, routing flow, state/WebSocket sync design, and clean, production-ready per-file TypeScript code for `apps/frontend` (React 19 + Vite + `react-router-dom`).  
> UI styling is intentionally minimal inline/basic CSS so the **logic, API integration, and real-time WebSocket sync** stay 100% clear and easy to follow.

---

## Table of Contents
1. [Frontend Architecture & Data Flow](#1-frontend-architecture--data-flow)
2. [Routes & User Flow](#2-routes--user-flow)
3. [Folder Structure & File Responsibilities](#3-folder-structure--file-responsibilities)
4. [Setup & Dependencies (`package.json`)](#4-setup--dependencies)
5. [Complete Code Per File](#5-complete-code-per-file)
   - [`src/types/index.ts`](#file-1-appsfrontendsrctypesindexts)
   - [`src/lib/api.ts`](#file-2-appsfrontendsrclibapits)
   - [`src/context/AuthContext.tsx`](#file-3-appsfrontendsrccontextauthcontexttsx)
   - [`src/hooks/useBoardSocket.ts`](#file-4-appsfrontendsrchooksuseboardsocketts)
   - [`src/components/Navbar.tsx`](#file-5-appsfrontendsrccomponentsnavbartsx)
   - [`src/components/IssueModal.tsx`](#file-6-appsfrontendsrccomponentsissuemodaltsx)
   - [`src/pages/AuthPage.tsx`](#file-7-appsfrontendsrcpagesauthpagetsx)
   - [`src/pages/OrganizationsPage.tsx`](#file-8-appsfrontendsrcpagesorganizationspagetsx)
   - [`src/pages/BoardsPage.tsx`](#file-9-appsfrontendsrcpagesboardspagetsx)
   - [`src/pages/BoardPage.tsx`](#file-10-appsfrontendsrcpagesboardpagetsx)
   - [`src/App.tsx`](#file-11-appsfrontendsrcapptsx)
   - [`src/main.tsx`](#file-12-appsfrontendsrcmaintsx)

---

## 1. Frontend Architecture & Data Flow

```mermaid
flowchart TD
    Auth["AuthContext (localStorage JWT)"] --> API["lib/api.ts (REST :3001 + Bearer Token)"]
    Auth --> WS["hooks/useBoardSocket.ts (WS :3002?token=...)"]
    API --> Pages["Pages: Auth / Orgs / Boards / Kanban Board"]
    Pages -->|"1. Save to Postgres via REST"| API
    Pages -->|"2. Broadcast saved payload"| WS
    WS -->|"3. Receive live peer events"| Pages
```

### Core Design Principles (Not Overengineered):
1. **Zero external state libraries (no Redux/Zustand):** Global auth lives in a small `AuthContext`; each page owns its own data via clean `useState` + `useEffect`.
2. **One `apiFetch` helper:** Automatically injects `Authorization: Bearer <token>`, parses JSON, throws readable backend error messages, and clears stale tokens on `401`.
3. **One `useBoardSocket` hook:** Handles WebSocket connection (`?token=...`), `join_board` / `leave_board`, online presence (`room_state`, `user_joined`, `user_left`), and live event callbacks.
4. **Native HTML5 Drag-and-Drop:** Uses built-in `draggable`, `onDragStart`, `onDragOver`, and `onDrop` (plus a quick fallback dropdown in the card modal) instead of heavy external DnD libraries—zero React 19 compatibility issues.

---

## 2. Routes & User Flow

| Route | Component | Auth Required | What It Does |
| :--- | :--- | :--- | :--- |
| `/signin` | `AuthPage` | Public only | Sign in (`POST /signin`), save JWT, redirect to `/orgs` |
| `/signup` | `AuthPage` | Public only | Register (`POST /signup`), save JWT, redirect to `/orgs` |
| `/orgs` | `OrganizationsPage` | Yes | List orgs (`GET /organizations`), create org, delete org (`OWNER`), invite teammate by email (`POST /invite`), join via orgId (`POST /accept`), leave org (`DELETE /membership`) |
| `/orgs/:orgId/boards` | `BoardsPage` | Yes | List boards (`GET /boards?orgId=...`), create board (auto-creates *To Do / In Progress / Done*), rename board, delete board |
| `/orgs/:orgId/boards/:boardId` | `BoardPage` | Yes | Full Kanban board: live online users bar, rename board, add/rename/delete columns (`Section`), add/drag-and-drop/edit/delete cards (`Issue`), live comments (`IssueModal`), real-time WebSocket sync |
| `*` | Redirect | — | Redirects to `/orgs` (if logged in) or `/signin` |

---

## 3. Folder Structure & File Responsibilities

```text
apps/frontend/
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── vite-env.d.ts                # Vite client types (enables import.meta.env)
    ├── main.tsx                     # Wraps <App /> with <BrowserRouter> and <AuthProvider>
    ├── App.tsx                      # Defines routes + ProtectedRoute / PublicOnlyRoute wrappers
    ├── types/
    │   └── index.ts                 # All TypeScript interfaces matching Prisma models + WS protocol
    ├── lib/
    │   └── api.ts                   # Fetch wrapper attaching JWT and throwing clean backend errors
    ├── context/
    │   └── AuthContext.tsx          # Manages token & user state in localStorage
    ├── hooks/
    │   └── useBoardSocket.ts        # Connects to ws://localhost:3002, manages room presence & emits/receives events
    ├── components/
    │   ├── Navbar.tsx               # Shared top navigation bar (user email + Sign out)
    │   └── IssueModal.tsx           # Modal to view/edit/delete an issue + CRUD comments in real time
    └── pages/
        ├── AuthPage.tsx             # Sign In / Sign Up screen
        ├── OrganizationsPage.tsx    # Workspaces dashboard + team invite/accept/leave controls
        ├── BoardsPage.tsx           # Boards list for a selected organization
        └── BoardPage.tsx            # Kanban board with drag-and-drop + live WebSocket updates
```

---

## 4. Setup & Dependencies

Only **`react-router-dom`** needs to be installed in `apps/frontend`:

```bash
cd apps/frontend
bun add react-router-dom
```

*(Optional `apps/frontend/.env` if you deploy later — defaults to `http://localhost:3001` and `ws://localhost:3002`)*:
```env
VITE_API_URL=http://localhost:3001
VITE_WS_URL=ws://localhost:3002
```

---

## 5. Complete Code Per File

> [!NOTE]
> Add `apps/frontend/src/vite-env.d.ts` with `/// <reference types="vite/client" />` so TypeScript recognizes `import.meta.env`.

---

### File 1: `apps/frontend/src/types/index.ts`

**Why:** Centralizes exact TypeScript types matching your Prisma schema (`User`, `Organization`, `Board`, `Section`, `Issue`, `Comment`) and WebSocket events (`apps/websockets/src/types.ts`).

```typescript
export type Role = "OWNER" | "ADMIN" | "MEMBER";
export type Priority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

export interface User {
  id: string;
  email: string;
  name?: string | null;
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

export interface Comment {
  id: string;
  content: string;
  issueId: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
  user?: User;
}

export interface Issue {
  id: string;
  title: string;
  description?: string | null;
  position: number;
  priority: Priority;
  boardId: string;
  sectionId: string;
  createdAt: string;
  updatedAt: string;
  comments?: Comment[];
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

export type IncomingWsMessage =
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
      data: any;
    }
  | {
      type: "error";
      message: string;
    };
```

---

### File 2: `apps/frontend/src/lib/api.ts`

**Why:** Keeps `fetch` boilerplate, base URL, `Authorization: Bearer <token>` injection, and error parsing out of UI components.

```typescript
const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3001";

export const TOKEN_STORAGE_KEY = "flowboard_token";
export const USER_STORAGE_KEY = "flowboard_user";

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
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
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (response.status === 401 && token) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(USER_STORAGE_KEY);
    }
    throw new Error(data.error || `Request failed (${response.status})`);
  }

  return data as T;
}
```

---

### File 3: `apps/frontend/src/context/AuthContext.tsx`

**Why:** Provides `user`, `token`, `signin`, `signup`, and `signout` across the entire app and persists login across page refreshes via `localStorage`.

```typescript
import React, { createContext, useContext, useState } from "react";
import { apiFetch, TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "../lib/api";
import type { User } from "../types";

interface AuthResponse {
  token: string;
  user: User;
}

interface AuthContextValue {
  user: User | null;
  token: string | null;
  signin: (email: string, password: string) => Promise<void>;
  signup: (email: string, password: string) => Promise<void>;
  signout: () => void;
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

  const signin = async (email: string, password: string) => {
    const data = await apiFetch<AuthResponse>("/signin", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    saveSession(data);
  };

  const signup = async (email: string, password: string) => {
    const data = await apiFetch<AuthResponse>("/signup", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    saveSession(data);
  };

  const signout = () => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, token, signin, signup, signout }}>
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

### File 4: `apps/frontend/src/hooks/useBoardSocket.ts`

**Why:** Isolates WebSocket connection, JWT handshake (`?token=...`), `join_board` / `leave_board`, active user presence, and automatic reconnection cleanly out of `BoardPage.tsx`.

```typescript
import { useEffect, useRef, useState, useCallback } from "react";
import type { BoardMutationEventType, IncomingWsMessage } from "../types";

const WS_URL = import.meta.env.VITE_WS_URL || "ws://localhost:3002";

interface UseBoardSocketOptions {
  boardId: string | undefined;
  token: string | null;
  onMutationEvent: (type: BoardMutationEventType, data: any) => void;
}

export function useBoardSocket({
  boardId,
  token,
  onMutationEvent,
}: UseBoardSocketOptions) {
  const [status, setStatus] = useState<"connecting" | "connected" | "disconnected">(
    "disconnected"
  );
  const [onlineUsers, setOnlineUsers] = useState<string[]>([]);
  const [wsError, setWsError] = useState<string | null>(null);

  const socketRef = useRef<WebSocket | null>(null);
  // Keep latest callback in a ref so WS effect doesn't reconnect on every render
  const eventHandlerRef = useRef(onMutationEvent);
  eventHandlerRef.current = onMutationEvent;

  useEffect(() => {
    if (!boardId || !token) return;

    let isUnmounted = false;
    let reconnectTimer: number | undefined;

    const connect = () => {
      if (isUnmounted) return;
      setStatus("connecting");
      setWsError(null);

      const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
      socketRef.current = ws;

      ws.onopen = () => {
        if (isUnmounted) return;
        setStatus("connected");
        ws.send(JSON.stringify({ type: "join_board", boardId }));
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as IncomingWsMessage;

          if (msg.type === "room_state") {
            setOnlineUsers(msg.users);
          } else if (msg.type === "user_joined") {
            setOnlineUsers((prev) =>
              prev.includes(msg.userId) ? prev : [...prev, msg.userId]
            );
          } else if (msg.type === "user_left") {
            setOnlineUsers((prev) => prev.filter((id) => id !== msg.userId));
          } else if (msg.type === "error") {
            setWsError(msg.message);
          } else {
            eventHandlerRef.current(msg.type, msg.data);
          }
        } catch {
          // Ignore non-JSON frames
        }
      };

      ws.onclose = () => {
        if (isUnmounted) return;
        setStatus("disconnected");
        setOnlineUsers([]);
        reconnectTimer = window.setTimeout(connect, 2000);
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
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "leave_board", boardId }));
        }
        ws.close();
      }
      socketRef.current = null;
    };
  }, [boardId, token]);

  const emitBoardEvent = useCallback(
    (type: BoardMutationEventType, data: unknown) => {
      const ws = socketRef.current;
      if (!boardId || !ws || ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type, boardId, data }));
    },
    [boardId]
  );

  return { status, onlineUsers, wsError, emitBoardEvent };
}
```

---

### File 5: `apps/frontend/src/components/Navbar.tsx`

**Why:** Shared header showing navigation back to Organizations, current user email, and Sign Out button.

```typescript
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function Navbar() {
  const { user, signout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    signout();
    navigate("/signin");
  };

  return (
    <header
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        padding: "12px 20px",
        borderBottom: "1px solid #ddd",
        background: "#fafafa",
      }}
    >
      <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
        <Link to="/orgs" style={{ fontWeight: 700, textDecoration: "none", color: "#111" }}>
          FlowBoard
        </Link>
        <Link to="/orgs" style={{ fontSize: 14, color: "#555" }}>
          Organizations
        </Link>
      </div>

      {user && (
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span style={{ fontSize: 13, color: "#555" }}>{user.email}</span>
          <button onClick={handleLogout}>Sign Out</button>
        </div>
      )}
    </header>
  );
}
```

---

### File 6: `apps/frontend/src/components/IssueModal.tsx`

**Why:** Keeps issue editing (`PUT /issue`), fallback column moving (`PUT /issue/move`), deleting (`DELETE /issue/:issueId`), and full comment CRUD (`GET /comments`, `POST /comment`, `PUT /comment`, `DELETE /comment/:commentId`) in a self-contained modal—emitting WS events on every change.

```typescript
import React, { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import type { BoardMutationEventType, Comment, Issue, Section } from "../types";

interface IssueModalProps {
  issueId: string;
  sections: Section[];
  incomingCommentEvent: { type: string; data: any; seq: number } | null;
  onClose: () => void;
  onIssueUpdated: (updated: Issue) => void;
  onIssueMoved: (fromSectionId: string, toSectionId: string, moved: Issue) => void;
  onIssueDeleted: (issueId: string) => void;
  emitBoardEvent: (type: BoardMutationEventType, data: unknown) => void;
}

export default function IssueModal({
  issueId,
  sections,
  incomingCommentEvent,
  onClose,
  onIssueUpdated,
  onIssueMoved,
  onIssueDeleted,
  emitBoardEvent,
}: IssueModalProps) {
  const { user } = useAuth();
  const [issue, setIssue] = useState<Issue | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [comments, setComments] = useState<Comment[]>([]);
  const [newComment, setNewComment] = useState("");
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<{ issue: Issue }>(`/issue/${issueId}`)
      .then((res) => {
        if (!active) return;
        setIssue(res.issue);
        setTitle(res.issue.title);
        setDescription(res.issue.description || "");
        setComments(res.issue.comments || []);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [issueId]);

  // Apply real-time comment events arriving from peers
  useEffect(() => {
    if (!incomingCommentEvent) return;
    const { type, data } = incomingCommentEvent;
    if (data?.issueId !== issueId) return;

    if (type === "comment:created" && data.comment) {
      setComments((prev) =>
        prev.some((c) => c.id === data.comment.id) ? prev : [...prev, data.comment]
      );
    } else if (type === "comment:updated" && data.comment) {
      setComments((prev) =>
        prev.map((c) => (c.id === data.comment.id ? data.comment : c))
      );
    } else if (type === "comment:deleted" && data.commentId) {
      setComments((prev) => prev.filter((c) => c.id !== data.commentId));
    }
  }, [incomingCommentEvent, issueId]);

  const handleSaveIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issue || !title.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{ issue: Issue }>("/issue", {
        method: "PUT",
        body: JSON.stringify({
          issueId: issue.id,
          title: title.trim(),
          description,
        }),
      });
      setIssue(res.issue);
      onIssueUpdated(res.issue);
      emitBoardEvent("issue:updated", res.issue);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleMoveSection = async (toSectionId: string) => {
    if (!issue || toSectionId === issue.sectionId) return;
    const fromSectionId = issue.sectionId;
    try {
      const res = await apiFetch<{ issue: Issue }>("/issue/move", {
        method: "PUT",
        body: JSON.stringify({ issueId: issue.id, toSectionId }),
      });
      setIssue(res.issue);
      onIssueMoved(fromSectionId, toSectionId, res.issue);
      emitBoardEvent("issue:moved", {
        issueId: issue.id,
        fromSectionId,
        toSectionId,
        issue: res.issue,
      });
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDeleteIssue = async () => {
    if (!issue) return;
    try {
      await apiFetch(`/issue/${issue.id}`, { method: "DELETE" });
      onIssueDeleted(issue.id);
      emitBoardEvent("issue:deleted", { issueId: issue.id });
      onClose();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newComment.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{ comment: Comment }>("/comment", {
        method: "POST",
        body: JSON.stringify({ issueId, content: newComment.trim() }),
      });
      setComments((prev) => [...prev, res.comment]);
      setNewComment("");
      emitBoardEvent("comment:created", { issueId, comment: res.comment });
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    if (!editingContent.trim()) return;
    try {
      const res = await apiFetch<{ comment: Comment }>("/comment", {
        method: "PUT",
        body: JSON.stringify({ commentId, content: editingContent.trim() }),
      });
      setComments((prev) =>
        prev.map((c) => (c.id === commentId ? res.comment : c))
      );
      setEditingCommentId(null);
      setEditingContent("");
      emitBoardEvent("comment:updated", { issueId, comment: res.comment });
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await apiFetch(`/comment/${commentId}`, { method: "DELETE" });
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      emitBoardEvent("comment:deleted", { issueId, commentId });
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.45)",
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "#fff",
          padding: 20,
          borderRadius: 8,
          width: "100%",
          maxWidth: 560,
          maxHeight: "90vh",
          overflowY: "auto",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Issue Details</h3>
          <button onClick={onClose}>Close</button>
        </div>

        {error && <p style={{ color: "red", fontSize: 13 }}>{error}</p>}

        {loading || !issue ? (
          <p>Loading issue...</p>
        ) : (
          <>
            <form onSubmit={handleSaveIssue} style={{ display: "grid", gap: 10 }}>
              <label>
                Title
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  style={{ width: "100%", padding: 6, boxSizing: "border-box" }}
                />
              </label>
              <label>
                Description
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  style={{ width: "100%", padding: 6, boxSizing: "border-box" }}
                />
              </label>
              <label>
                Column
                <select
                  value={issue.sectionId}
                  onChange={(e) => handleMoveSection(e.target.value)}
                  style={{ marginLeft: 8, padding: 4 }}
                >
                  {sections.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      {sec.title}
                    </option>
                  ))}
                </select>
              </label>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <button type="submit">Save Changes</button>
                <button
                  type="button"
                  onClick={handleDeleteIssue}
                  style={{ color: "red" }}
                >
                  Delete Issue
                </button>
              </div>
            </form>

            <hr style={{ margin: "20px 0" }} />

            <h4 style={{ marginTop: 0 }}>Comments ({comments.length})</h4>
            <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
              {comments.map((c) => (
                <div
                  key={c.id}
                  style={{ border: "1px solid #e5e5e5", padding: 8, borderRadius: 4 }}
                >
                  <div style={{ fontSize: 12, color: "#666", marginBottom: 4 }}>
                    <strong>{c.user?.email || c.userId}</strong>
                  </div>

                  {editingCommentId === c.id ? (
                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        value={editingContent}
                        onChange={(e) => setEditingContent(e.target.value)}
                        style={{ flex: 1, padding: 4 }}
                      />
                      <button onClick={() => handleSaveCommentEdit(c.id)}>Save</button>
                      <button onClick={() => setEditingCommentId(null)}>Cancel</button>
                    </div>
                  ) : (
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <span>{c.content}</span>
                      {user?.id === c.userId && (
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            onClick={() => {
                              setEditingCommentId(c.id);
                              setEditingContent(c.content);
                            }}
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => handleDeleteComment(c.id)}
                            style={{ color: "red" }}
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <form onSubmit={handleAddComment} style={{ display: "flex", gap: 8 }}>
              <input
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
                placeholder="Write a comment..."
                style={{ flex: 1, padding: 6 }}
              />
              <button type="submit">Post</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
```

---

### File 7: `apps/frontend/src/pages/AuthPage.tsx`

**Why:** Handles both `/signin` and `/signup`, validates input, displays server errors, and redirects to `/orgs` on success.

```typescript
import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

interface AuthPageProps {
  mode: "signin" | "signup";
}

export default function AuthPage({ mode }: AuthPageProps) {
  const { signin, signup } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (mode === "signin") {
        await signin(email.trim(), password);
      } else {
        await signup(email.trim(), password);
      }
      navigate("/orgs");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ maxWidth: 380, margin: "80px auto", padding: 20, border: "1px solid #ddd" }}>
      <h2 style={{ marginTop: 0 }}>
        {mode === "signin" ? "Sign In to FlowBoard" : "Create FlowBoard Account"}
      </h2>

      {error && <p style={{ color: "red", fontSize: 13 }}>{error}</p>}

      <form onSubmit={handleSubmit} style={{ display: "grid", gap: 12 }}>
        <label>
          Email
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            style={{ width: "100%", padding: 8, boxSizing: "border-box", marginTop: 4 }}
          />
        </label>
        <label>
          Password {mode === "signup" && "(min 6 chars)"}
          <input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={{ width: "100%", padding: 8, boxSizing: "border-box", marginTop: 4 }}
          />
        </label>
        <button type="submit" disabled={submitting} style={{ padding: 10 }}>
          {submitting
            ? "Please wait..."
            : mode === "signin"
            ? "Sign In"
            : "Sign Up"}
        </button>
      </form>

      <p style={{ marginTop: 16, fontSize: 14 }}>
        {mode === "signin" ? (
          <>
            No account yet? <Link to="/signup">Sign up</Link>
          </>
        ) : (
          <>
            Already have an account? <Link to="/signin">Sign in</Link>
          </>
        )}
      </p>
    </div>
  );
}
```

---

### File 8: `apps/frontend/src/pages/OrganizationsPage.tsx`

**Why:** Covers every organization and membership endpoint (`GET /organizations`, `POST /organization`, `DELETE /organization`, `POST /invite`, `POST /accept`, `DELETE /membership`).

```typescript
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Navbar from "../components/Navbar";
import { apiFetch } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import type { Organization } from "../types";

export default function OrganizationsPage() {
  const { user } = useAuth();
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Create org form
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  // Accept invite by orgId form
  const [acceptOrgId, setAcceptOrgId] = useState("");

  // Invite email per orgId
  const [inviteEmails, setInviteEmails] = useState<Record<string, string>>({});

  const loadOrgs = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ organizations: Organization[] }>("/organizations");
      setOrgs(res.organizations);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOrgs();
  }, []);

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    setStatusMsg(null);
    try {
      await apiFetch("/organization", {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), description: description.trim() || undefined }),
      });
      setName("");
      setDescription("");
      await loadOrgs();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDeleteOrg = async (orgId: string) => {
    setError(null);
    try {
      await apiFetch("/organization", {
        method: "DELETE",
        body: JSON.stringify({ orgId }),
      });
      setOrgs((prev) => prev.filter((o) => o.id !== orgId));
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleLeaveOrg = async (orgId: string) => {
    if (!user) return;
    setError(null);
    try {
      await apiFetch("/membership", {
        method: "DELETE",
        body: JSON.stringify({ userId: user.id, orgId }),
      });
      setOrgs((prev) => prev.filter((o) => o.id !== orgId));
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleInvite = async (e: React.FormEvent, orgId: string) => {
    e.preventDefault();
    const email = (inviteEmails[orgId] || "").trim();
    if (!email) return;
    setError(null);
    setStatusMsg(null);
    try {
      await apiFetch("/invite", {
        method: "POST",
        body: JSON.stringify({ email, orgId }),
      });
      setInviteEmails((prev) => ({ ...prev, [orgId]: "" }));
      setStatusMsg(`Invited ${email} to organization`);
      await loadOrgs();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acceptOrgId.trim()) return;
    setError(null);
    setStatusMsg(null);
    try {
      await apiFetch("/accept", {
        method: "POST",
        body: JSON.stringify({ orgId: acceptOrgId.trim() }),
      });
      setAcceptOrgId("");
      setStatusMsg("Joined organization!");
      await loadOrgs();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div>
      <Navbar />
      <main style={{ maxWidth: 850, margin: "24px auto", padding: "0 16px" }}>
        <h2>Your Organizations</h2>

        {error && <p style={{ color: "red" }}>{error}</p>}
        {statusMsg && <p style={{ color: "green" }}>{statusMsg}</p>}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 24 }}>
          <form
            onSubmit={handleCreateOrg}
            style={{ border: "1px solid #ddd", padding: 14, display: "grid", gap: 8 }}
          >
            <h4 style={{ margin: 0 }}>Create Organization</h4>
            <input
              placeholder="Organization name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <input
              placeholder="Description (optional)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <button type="submit">Create</button>
          </form>

          <form
            onSubmit={handleAcceptInvite}
            style={{ border: "1px solid #ddd", padding: 14, display: "grid", gap: 8, alignContent: "start" }}
          >
            <h4 style={{ margin: 0 }}>Join Organization by ID</h4>
            <input
              placeholder="Organization ID"
              value={acceptOrgId}
              onChange={(e) => setAcceptOrgId(e.target.value)}
              required
            />
            <button type="submit">Accept / Join</button>
          </form>
        </div>

        {loading ? (
          <p>Loading organizations...</p>
        ) : orgs.length === 0 ? (
          <p>No organizations yet. Create one above!</p>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            {orgs.map((org) => (
              <div key={org.id} style={{ border: "1px solid #ccc", padding: 14 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <Link to={`/orgs/${org.id}/boards`} style={{ fontSize: 18, fontWeight: 600 }}>
                      {org.name}
                    </Link>{" "}
                    <span style={{ fontSize: 12, color: "#666" }}>({org.role})</span>
                    <div style={{ fontSize: 12, color: "#666" }}>
                      ID: <code>{org.id}</code> | Boards: {org._count?.boards ?? 0} | Members:{" "}
                      {org._count?.memberships ?? 0}
                    </div>
                    {org.description && <p style={{ margin: "6px 0 0" }}>{org.description}</p>}
                  </div>

                  <div style={{ display: "flex", gap: 8 }}>
                    <Link to={`/orgs/${org.id}/boards`}>
                      <button>Open Boards</button>
                    </Link>
                    {org.role === "OWNER" ? (
                      <button onClick={() => handleDeleteOrg(org.id)} style={{ color: "red" }}>
                        Delete Org
                      </button>
                    ) : (
                      <button onClick={() => handleLeaveOrg(org.id)}>Leave</button>
                    )}
                  </div>
                </div>

                {(org.role === "OWNER" || org.role === "ADMIN") && (
                  <form
                    onSubmit={(e) => handleInvite(e, org.id)}
                    style={{ marginTop: 10, display: "flex", gap: 8 }}
                  >
                    <input
                      type="email"
                      placeholder="Invite user by email..."
                      value={inviteEmails[org.id] || ""}
                      onChange={(e) =>
                        setInviteEmails((prev) => ({ ...prev, [org.id]: e.target.value }))
                      }
                      style={{ flex: 1, padding: 4 }}
                    />
                    <button type="submit">Invite</button>
                  </form>
                )}
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
```

---

### File 9: `apps/frontend/src/pages/BoardsPage.tsx`

**Why:** Lists boards in an organization (`GET /boards?orgId=...`) and handles creating (`POST /board`), renaming (`PUT /board`), and deleting (`DELETE /board`).

```typescript
import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import Navbar from "../components/Navbar";
import { apiFetch } from "../lib/api";
import type { Board } from "../types";

export default function BoardsPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [boards, setBoards] = useState<Board[]>([]);
  const [title, setTitle] = useState("");
  const [editingBoardId, setEditingBoardId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadBoards = async () => {
    if (!orgId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ boards: Board[] }>(`/boards?orgId=${orgId}`);
      setBoards(res.boards);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBoards();
  }, [orgId]);

  const handleCreateBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !title.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{ board: Board }>("/board", {
        method: "POST",
        body: JSON.stringify({ title: title.trim(), orgId }),
      });
      setBoards((prev) => [res.board, ...prev]);
      setTitle("");
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRenameBoard = async (boardId: string) => {
    if (!editingTitle.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{ board: Board }>("/board", {
        method: "PUT",
        body: JSON.stringify({ boardId, title: editingTitle.trim() }),
      });
      setBoards((prev) =>
        prev.map((b) => (b.id === boardId ? { ...b, title: res.board.title } : b))
      );
      setEditingBoardId(null);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDeleteBoard = async (boardId: string) => {
    setError(null);
    try {
      await apiFetch("/board", {
        method: "DELETE",
        body: JSON.stringify({ boardId }),
      });
      setBoards((prev) => prev.filter((b) => b.id !== boardId));
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div>
      <Navbar />
      <main style={{ maxWidth: 850, margin: "24px auto", padding: "0 16px" }}>
        <div style={{ marginBottom: 12 }}>
          <Link to="/orgs">← Back to Organizations</Link>
        </div>

        <h2>Boards</h2>
        {error && <p style={{ color: "red" }}>{error}</p>}

        <form onSubmit={handleCreateBoard} style={{ display: "flex", gap: 8, marginBottom: 20 }}>
          <input
            placeholder="New board title..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            style={{ flex: 1, padding: 8 }}
          />
          <button type="submit">Create Board</button>
        </form>

        {loading ? (
          <p>Loading boards...</p>
        ) : boards.length === 0 ? (
          <p>No boards yet. Create your first board above!</p>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            {boards.map((board) => (
              <div
                key={board.id}
                style={{
                  border: "1px solid #ccc",
                  padding: 14,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                {editingBoardId === board.id ? (
                  <div style={{ display: "flex", gap: 8, flex: 1, marginRight: 12 }}>
                    <input
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      style={{ flex: 1, padding: 4 }}
                    />
                    <button onClick={() => handleRenameBoard(board.id)}>Save</button>
                    <button onClick={() => setEditingBoardId(null)}>Cancel</button>
                  </div>
                ) : (
                  <div>
                    <Link
                      to={`/orgs/${orgId}/boards/${board.id}`}
                      style={{ fontSize: 18, fontWeight: 600 }}
                    >
                      {board.title}
                    </Link>
                    <div style={{ fontSize: 12, color: "#666" }}>
                      Columns: {board.sections?.length ?? 0}
                    </div>
                  </div>
                )}

                <div style={{ display: "flex", gap: 8 }}>
                  <Link to={`/orgs/${orgId}/boards/${board.id}`}>
                    <button>Open</button>
                  </Link>
                  <button
                    onClick={() => {
                      setEditingBoardId(board.id);
                      setEditingTitle(board.title);
                    }}
                  >
                    Rename
                  </button>
                  <button onClick={() => handleDeleteBoard(board.id)} style={{ color: "red" }}>
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
```

---

### File 10: `apps/frontend/src/pages/BoardPage.tsx`

**Why:** The core Kanban workspace. Loads the board, renders sections and issues, supports native HTML5 drag-and-drop across columns (`PUT /issue/move`), section/issue CRUD, opens `IssueModal`, and syncs every action live with peers via `useBoardSocket`.

```typescript
import React, { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import Navbar from "../components/Navbar";
import IssueModal from "../components/IssueModal";
import { useAuth } from "../context/AuthContext";
import { useBoardSocket } from "../hooks/useBoardSocket";
import { apiFetch } from "../lib/api";
import type { Board, BoardMutationEventType, Issue, Section } from "../types";

export default function BoardPage() {
  const { orgId, boardId } = useParams<{ orgId: string; boardId: string }>();
  const { token } = useAuth();

  const [board, setBoard] = useState<Board | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Form states
  const [newSectionTitle, setNewSectionTitle] = useState("");
  const [newIssueTitles, setNewIssueTitles] = useState<Record<string, string>>({});
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingSectionTitle, setEditingSectionTitle] = useState("");

  // Drag & Modal states
  const [draggedIssue, setDraggedIssue] = useState<{
    issueId: string;
    fromSectionId: string;
  } | null>(null);
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [commentEvent, setCommentEvent] = useState<{
    type: string;
    data: any;
    seq: number;
  } | null>(null);

  // State helpers shared by local mutations and incoming WebSocket events
  const applyIssueMoved = useCallback(
    (fromSectionId: string, toSectionId: string, movedIssue: Issue) => {
      setSections((prev) =>
        prev.map((sec) => {
          if (sec.id === fromSectionId && fromSectionId !== toSectionId) {
            return {
              ...sec,
              issues: sec.issues.filter((i) => i.id !== movedIssue.id),
            };
          }
          if (sec.id === toSectionId) {
            const without = sec.issues.filter((i) => i.id !== movedIssue.id);
            return { ...sec, issues: [...without, movedIssue] };
          }
          return sec;
        })
      );
    },
    []
  );

  const handleIncomingWsMutation = useCallback(
    (type: BoardMutationEventType, data: any) => {
      switch (type) {
        case "board:updated":
          if (data?.title) {
            setBoard((prev) => (prev ? { ...prev, title: data.title } : prev));
          }
          break;

        case "section:created":
          if (data?.id) {
            setSections((prev) =>
              prev.some((s) => s.id === data.id)
                ? prev
                : [...prev, { ...data, issues: data.issues || [] }]
            );
          }
          break;

        case "section:updated":
          if (data?.id) {
            setSections((prev) =>
              prev.map((s) => (s.id === data.id ? { ...s, title: data.title } : s))
            );
          }
          break;

        case "section:deleted":
          if (data?.sectionId) {
            setSections((prev) => prev.filter((s) => s.id !== data.sectionId));
          }
          break;

        case "issue:created":
          if (data?.id && data?.sectionId) {
            setSections((prev) =>
              prev.map((s) =>
                s.id === data.sectionId && !s.issues.some((i) => i.id === data.id)
                  ? { ...s, issues: [...s.issues, data] }
                  : s
              )
            );
          }
          break;

        case "issue:updated":
          if (data?.id) {
            setSections((prev) =>
              prev.map((s) => ({
                ...s,
                issues: s.issues.map((i) => (i.id === data.id ? data : i)),
              }))
            );
          }
          break;

        case "issue:moved":
          if (data?.fromSectionId && data?.toSectionId && data?.issue) {
            applyIssueMoved(data.fromSectionId, data.toSectionId, data.issue);
          }
          break;

        case "issue:deleted":
          if (data?.issueId) {
            setSections((prev) =>
              prev.map((s) => ({
                ...s,
                issues: s.issues.filter((i) => i.id !== data.issueId),
              }))
            );
            setSelectedIssueId((curr) => (curr === data.issueId ? null : curr));
          }
          break;

        case "comment:created":
        case "comment:updated":
        case "comment:deleted":
          setCommentEvent((prev) => ({ type, data, seq: (prev?.seq ?? 0) + 1 }));
          break;
      }
    },
    [applyIssueMoved]
  );

  const { status, onlineUsers, wsError, emitBoardEvent } = useBoardSocket({
    boardId,
    token,
    onMutationEvent: handleIncomingWsMutation,
  });

  useEffect(() => {
    if (!orgId || !boardId) return;
    let active = true;
    setLoading(true);
    setError(null);

    apiFetch<{ boards: Board[] }>(`/boards?orgId=${orgId}`)
      .then((res) => {
        if (!active) return;
        const found = res.boards.find((b) => b.id === boardId);
        if (!found) {
          setError("Board not found");
          return;
        }
        setBoard(found);
        setSections(found.sections || []);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [orgId, boardId]);

  const handleAddSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!boardId || !newSectionTitle.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{ section: Section }>("/section", {
        method: "POST",
        body: JSON.stringify({ title: newSectionTitle.trim(), boardId }),
      });
      const created: Section = { ...res.section, issues: [] };
      setSections((prev) => [...prev, created]);
      setNewSectionTitle("");
      emitBoardEvent("section:created", created);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRenameSection = async (sectionId: string) => {
    if (!editingSectionTitle.trim()) return;
    try {
      const res = await apiFetch<{ section: Section }>("/section", {
        method: "PUT",
        body: JSON.stringify({ sectionId, title: editingSectionTitle.trim() }),
      });
      setSections((prev) =>
        prev.map((s) => (s.id === sectionId ? { ...s, title: res.section.title } : s))
      );
      setEditingSectionId(null);
      emitBoardEvent("section:updated", res.section);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDeleteSection = async (sectionId: string) => {
    try {
      await apiFetch("/section", {
        method: "DELETE",
        body: JSON.stringify({ sectionId }),
      });
      setSections((prev) => prev.filter((s) => s.id !== sectionId));
      emitBoardEvent("section:deleted", { sectionId });
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAddIssue = async (e: React.FormEvent, sectionId: string) => {
    e.preventDefault();
    const title = (newIssueTitles[sectionId] || "").trim();
    if (!boardId || !title) return;
    setError(null);
    try {
      const res = await apiFetch<{ issue: Issue }>("/issue", {
        method: "POST",
        body: JSON.stringify({ title, boardId, sectionId }),
      });
      setSections((prev) =>
        prev.map((s) =>
          s.id === sectionId ? { ...s, issues: [...s.issues, res.issue] } : s
        )
      );
      setNewIssueTitles((prev) => ({ ...prev, [sectionId]: "" }));
      emitBoardEvent("issue:created", res.issue);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDropOnSection = async (toSectionId: string) => {
    if (!draggedIssue) return;
    const { issueId, fromSectionId } = draggedIssue;
    setDraggedIssue(null);

    if (fromSectionId === toSectionId) return;

    try {
      const res = await apiFetch<{ issue: Issue }>("/issue/move", {
        method: "PUT",
        body: JSON.stringify({ issueId, toSectionId }),
      });
      applyIssueMoved(fromSectionId, toSectionId, res.issue);
      emitBoardEvent("issue:moved", {
        issueId,
        fromSectionId,
        toSectionId,
        issue: res.issue,
      });
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div>
      <Navbar />
      <main style={{ padding: 16 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 16,
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div>
            <Link to={`/orgs/${orgId}/boards`} style={{ fontSize: 13 }}>
              ← Back to Boards
            </Link>
            <h2 style={{ margin: "4px 0 0" }}>{board?.title || "Board"}</h2>
          </div>

          <div style={{ fontSize: 13 }}>
            WS: <strong>{status.toUpperCase()}</strong> | Online Users:{" "}
            <strong>{onlineUsers.length}</strong>{" "}
            {onlineUsers.length > 0 && `(${onlineUsers.join(", ")})`}
          </div>
        </div>

        {(error || wsError) && (
          <p style={{ color: "red", fontSize: 13 }}>{error || wsError}</p>
        )}

        <form onSubmit={handleAddSection} style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <input
            placeholder="New column title..."
            value={newSectionTitle}
            onChange={(e) => setNewSectionTitle(e.target.value)}
            style={{ padding: 6 }}
          />
          <button type="submit">Add Column</button>
        </form>

        {loading ? (
          <p>Loading board...</p>
        ) : (
          <div style={{ display: "flex", gap: 16, alignItems: "flex-start", overflowX: "auto" }}>
            {sections.map((section) => (
              <div
                key={section.id}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => void handleDropOnSection(section.id)}
                style={{
                  minWidth: 270,
                  width: 270,
                  background: "#f4f5f7",
                  border: "1px solid #ddd",
                  borderRadius: 6,
                  padding: 10,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 10,
                  }}
                >
                  {editingSectionId === section.id ? (
                    <div style={{ display: "flex", gap: 4, flex: 1 }}>
                      <input
                        value={editingSectionTitle}
                        onChange={(e) => setEditingSectionTitle(e.target.value)}
                        style={{ width: "100%" }}
                      />
                      <button onClick={() => handleRenameSection(section.id)}>Ok</button>
                    </div>
                  ) : (
                    <strong
                      onDoubleClick={() => {
                        setEditingSectionId(section.id);
                        setEditingSectionTitle(section.title);
                      }}
                      title="Double-click to rename"
                      style={{ cursor: "pointer" }}
                    >
                      {section.title} ({section.issues.length})
                    </strong>
                  )}

                  <button
                    onClick={() => handleDeleteSection(section.id)}
                    style={{ color: "red", fontSize: 12 }}
                  >
                    ×
                  </button>
                </div>

                <div style={{ display: "grid", gap: 8, marginBottom: 10 }}>
                  {section.issues.map((issue) => (
                    <div
                      key={issue.id}
                      draggable
                      onDragStart={() =>
                        setDraggedIssue({ issueId: issue.id, fromSectionId: section.id })
                      }
                      onClick={() => setSelectedIssueId(issue.id)}
                      style={{
                        background: "#fff",
                        border: "1px solid #ccc",
                        borderRadius: 4,
                        padding: 10,
                        cursor: "grab",
                      }}
                    >
                      <div style={{ fontWeight: 500 }}>{issue.title}</div>
                      {issue.description && (
                        <div style={{ fontSize: 12, color: "#666", marginTop: 4 }}>
                          {issue.description}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <form
                  onSubmit={(e) => handleAddIssue(e, section.id)}
                  style={{ display: "flex", gap: 4 }}
                >
                  <input
                    placeholder="Add issue..."
                    value={newIssueTitles[section.id] || ""}
                    onChange={(e) =>
                      setNewIssueTitles((prev) => ({
                        ...prev,
                        [section.id]: e.target.value,
                      }))
                    }
                    style={{ flex: 1, padding: 5 }}
                  />
                  <button type="submit">+</button>
                </form>
              </div>
            ))}
          </div>
        )}
      </main>

      {selectedIssueId && (
        <IssueModal
          issueId={selectedIssueId}
          sections={sections}
          incomingCommentEvent={commentEvent}
          onClose={() => setSelectedIssueId(null)}
          onIssueUpdated={(updated) => {
            setSections((prev) =>
              prev.map((s) => ({
                ...s,
                issues: s.issues.map((i) => (i.id === updated.id ? updated : i)),
              }))
            );
          }}
          onIssueMoved={applyIssueMoved}
          onIssueDeleted={(deletedId) => {
            setSections((prev) =>
              prev.map((s) => ({
                ...s,
                issues: s.issues.filter((i) => i.id !== deletedId),
              }))
            );
          }}
          emitBoardEvent={emitBoardEvent}
        />
      )}
    </div>
  );
}
```

---

### File 11: `apps/frontend/src/App.tsx`

**Why:** Replaces the temporary WebSocket tester with the real route table and auth guards (`ProtectedRoute` / `PublicOnlyRoute`).

```typescript
import React from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import AuthPage from "./pages/AuthPage";
import OrganizationsPage from "./pages/OrganizationsPage";
import BoardsPage from "./pages/BoardsPage";
import BoardPage from "./pages/BoardPage";

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { token } = useAuth();
  if (!token) {
    return <Navigate to="/signin" replace />;
  }
  return <>{children}</>;
}

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { token } = useAuth();
  if (token) {
    return <Navigate to="/orgs" replace />;
  }
  return <>{children}</>;
}

export default function App() {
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
        path="/orgs"
        element={
          <ProtectedRoute>
            <OrganizationsPage />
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
```

---

### File 12: `apps/frontend/src/main.tsx`

**Why:** Wraps `<App />` in `<BrowserRouter>` and `<AuthProvider>` at the root.

```typescript
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import App from "./App";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
```

*(Note: Also remove the dark inline background style from `apps/frontend/index.html` `<body>` if you want a plain white background while building out the basic UI!)*
