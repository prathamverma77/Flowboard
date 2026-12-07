export type Role = "OWNER" | "ADMIN" | "MEMBER";
export type Priority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

export interface User{
    id: string;
    email: string;
    name?: string | null;
}

export interface Organization {
    id: string,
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