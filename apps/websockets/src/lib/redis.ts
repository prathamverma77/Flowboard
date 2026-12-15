import Redis, { MaxRetriesPerRequestError } from "ioredis";
import { env } from "../config/env";
import type {
  BoardMutationEventType,
  NotificationPayload,
  ServerToClientMessage,
} from "../types";

export const WS_PUBSUB_CHANNEL = "flowboard:ws";



export type WsPubSubPayload =
  | {
      kind: "board_event";
      boardId: string;
      actorUserId: string;
      type: BoardMutationEventType;
      data: unknown;
    }
  | {
      kind: "user_notification";
      userId: string;
      notification: NotificationPayload;
    }
  | {
      kind: "ephemeral_board_event";
      boardId: string;
      excludeConnectionId: string;
      message: ServerToClientMessage;
    }
  | {
      kind: "force_leave_org";
      userId: string;
      boardIds: string[];
    };

let pubClient: Redis | null = null;
let subClient: Redis | null = null;

export function isWsRedisEnabled(): boolean {
  return Boolean(env.REDIS_URL);
}


export async function publishWsPubSub(payload: WsPubSubPayload): Promise<boolean> {
    if(!pubClient || pubClient.status !== "ready"){
        return false;
    }

    try{
        await pubClient.publish(WS_PUBSUB_CHANNEL, JSON.stringify(payload));
        return true;
    } catch (err) {
        console.error("WS Redis publish error:", err);
        return false;
    }
}

export function initWsPubSub(
  onMessage: (payload: WsPubSubPayload) => void
): void {
  if (!env.REDIS_URL) {
    console.log("WS REDIS_URL not set; running in single-instance local mode");
    return;
  }

  pubClient = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });

  subClient = pubClient.duplicate({
    enableOfflineQueue: true,
    MaxRetriesPerRequest:null,
  })
  

  pubClient.on("error", (err) => console.error("WS Redis pub error:", err.message));
  subClient.on("error", (err) => console.error("WS Redis sub error:", err.message));

  // Attach listener ONCE at startup (never inside connection handlers!)
  subClient.on("message", (channel, raw) => {
    if (channel !== WS_PUBSUB_CHANNEL) return;
    try {
      const parsed = JSON.parse(raw) as WsPubSubPayload;
      onMessage(parsed);
    } catch (err) {
      console.error("Invalid WS Pub/Sub JSON:", err);
    }
  });

  subClient.on("ready", () => {
    void subClient?.subscribe(WS_PUBSUB_CHANNEL).then(()=> {
      console.log(`WebSockets subscribed to Redis channel: ${WS_PUBSUB_CHANNEL}`);
    })
  })
}
