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
  connectionId: string;
  userId: string;
  user: PresenceUser;
  joinedBoards: Set<string>;
  isAlive: boolean;
  tokenExpiresAt?: number;
}

// Server-authoritative events emitted ONLY by apps/backend after Postgres commits
export type BoardMutationEventType =
  | "board:updated"
  | "board:deleted"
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