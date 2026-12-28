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
