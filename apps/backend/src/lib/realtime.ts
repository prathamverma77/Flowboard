import { env } from "../config/env";
import { getRedisClient, isRedisReady } from "./redis";

const WS_PUBSUB_CHANNEL = "flowboard:ws";

export type BoardRealtimeEventType =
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


async function publishRealtimePayload(payload: unknown): Promise<void> {
  const redis = getRedisClient();
  if (redis && isRedisReady()) {
    try {
      await redis.publish(WS_PUBSUB_CHANNEL, JSON.stringify(payload));
      return;
    } catch (err) {
      console.error("Redis Pub/Sub push failed, falling back to HTTP:", err);
    }
  }

  // Fallback for non-Redis local dev or transient Redis reconnect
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
  await publishRealtimePayload({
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
  await publishRealtimePayload({
    kind: "user_notification",
    userId,
    notification,
  });
}

export async function emitForceLeaveOrg({
  userId,
  boardIds,
}: {
  userId: string;
  boardIds: string[];
}): Promise<void> {
  if (boardIds.length === 0) return;
  await publishRealtimePayload({
    kind: "force_leave_org",
    userId,
    boardIds,
  });
}