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