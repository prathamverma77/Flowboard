import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { env } from "./config/env";
import { roomManager } from "./roomManager";
import type { BoardMutationEventType, NotificationPayload } from "./types";

const ALLOWED_BOARD_EVENTS = new Set<BoardMutationEventType>([
  "board:updated",
  "board:deleted",
  "section:created",
  "section:updated",
  "section:reordered",
  "section:deleted",
  "issue:created",
  "issue:updated",
  "issue:moved",
  "issue:deleted",
  "comment:created",
  "comment:updated",
  "comment:deleted",
]);

type InternalBroadcastBody =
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
      kind: "force_leave_org";
      userId: string;
      boardIds: string[];
    };

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function verifyInternalSecret(headerValue: string | string[] | undefined): boolean {
  if (typeof headerValue !== "string" || headerValue.length === 0) {
    return false;
  }

  const provided = Buffer.from(headerValue, "utf8");
  const expected = Buffer.from(env.INTERNAL_WS_SECRET, "utf8");

  if (provided.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(provided, expected);
}

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB safety cap

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new Error("Payload too large");
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString("utf8");
  return JSON.parse(raw);
}

export async function handleInternalHttpRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const urlPath = (req.url || "/").split("?")[0];

  if (req.method === "GET" && urlPath === "/health") {
    sendJson(res, 200, { status: "ok", service: "websockets" });
    return;
  }

  if (req.method !== "POST" || urlPath !== "/internal/broadcast") {
    sendJson(res, 404, { error: "Not found" });
    return;
  }

  if (!verifyInternalSecret(req.headers["x-internal-secret"])) {
    sendJson(res, 401, { error: "Invalid internal secret" });
    return;
  }

  let body: InternalBroadcastBody;
  try {
    body = (await readJsonBody(req)) as InternalBroadcastBody;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid JSON body";
    sendJson(res, 400, { error: message });
    return;
  }

  if (!body || typeof body !== "object") {
    sendJson(res, 400, { error: "Request body must be an object" });
    return;
  }

  // 1. Broadcast verified board mutation to all sockets currently in that board room
  if (body.kind === "board_event") {
    if (
      typeof body.boardId !== "string" ||
      !body.boardId ||
      typeof body.actorUserId !== "string" ||
      !body.actorUserId ||
      !ALLOWED_BOARD_EVENTS.has(body.type)
    ) {
      sendJson(res, 400, { error: "Invalid board_event payload" });
      return;
    }

    roomManager.broadcast(body.boardId, {
      type: body.type,
      boardId: body.boardId,
      userId: body.actorUserId,
      data: body.data,
    });

    sendJson(res, 200, { ok: true });
    return;
  }

  // 2. Push real-time notification directly to all open tabs of a user
  if (body.kind === "user_notification") {
    if (
      typeof body.userId !== "string" ||
      !body.userId ||
      !body.notification ||
      typeof body.notification !== "object"
    ) {
      sendJson(res, 400, { error: "Invalid user_notification payload" });
      return;
    }

    roomManager.sendToUser(body.userId, {
      type: "notification:new",
      notification: body.notification,
    });

    sendJson(res, 200, { ok: true });
    return;
  }

  // 3. Evict a removed/deleted org member from active board rooms immediately
  if (body.kind === "force_leave_org") {
    if (
      typeof body.userId !== "string" ||
      !body.userId ||
      !Array.isArray(body.boardIds) ||
      !body.boardIds.every((id) => typeof id === "string" && id.length > 0)
    ) {
      sendJson(res, 400, { error: "Invalid force_leave_org payload" });
      return;
    }

    roomManager.evictUserFromBoards(body.userId, body.boardIds);
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 400, { error: "Unsupported broadcast kind" });
}
