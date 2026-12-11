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