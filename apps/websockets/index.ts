import crypto from "node:crypto";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { authenticateWsConnection } from "./src/auth";
import { handleBoardMessage } from "./src/boardEvents";
import { env } from "./src/config/env";
import { handleInternalHttpRequest } from "./src/internalHandler";
import {
  initWsPubSub,
  isWsRedisEnabled,
  publishWsPubSub,
} from "./src/lib/redis";
import { roomManager } from "./src/roomManager";
import type { AuthenticatedSocket, PresenceUser } from "./src/types";

const httpServer = createServer((req, res) => {
  void handleInternalHttpRequest(req, res).catch((err) => {
    console.error("Internal HTTP handler error:", err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Internal server error" }));
    }
  });
});

// noServer: true lets us run async DB lookup on upgrade AND share the port with /internal/broadcast
const wss = new WebSocketServer({ noServer: true });

function setupAuthenticatedSocket(
  socket: AuthenticatedSocket,
  user: PresenceUser,
  tokenExpiresAt?: number
): void {
  socket.connectionId = crypto.randomUUID();
  socket.userId = user.id;
  socket.user = user;
  socket.joinedBoards = new Set<string>();
  socket.isAlive = true;
  socket.tokenExpiresAt = tokenExpiresAt;

  roomManager.registerUserSocket(socket);

  socket.on("pong", () => {
    socket.isAlive = true;
  });

  socket.on("message", (data) => {
    void handleBoardMessage(socket, data);
  });

  socket.on("close", () => {
    roomManager.unregisterUserSocket(socket);

    const leftRooms = roomManager.leaveAllRooms(socket);
    for (const { boardId, wentOffline } of leftRooms) {
      if (wentOffline) {
        const leaveMsg = {
          type: "user_left" as const,
          boardId,
          userId: socket.userId,
        };
        if (isWsRedisEnabled()) {
          void publishWsPubSub({
            kind: "ephemeral_board_event",
            boardId,
            excludeConnectionId: socket.connectionId,
            message: leaveMsg,
          }).then((published) => {
            if (!published) {
              roomManager.broadcast(boardId, leaveMsg);
            }
          });
        } else {
          roomManager.broadcast(boardId, leaveMsg);
        }
      }
    }
  });

  socket.on("error", (err) => {
    console.error(`Websocket error for user ${socket.userId}:`, err);
  });
}

httpServer.on("upgrade", (req, rawTcpSocket, head) => {
  void authenticateWsConnection(req)
    .then((authResult) => {
      if (!authResult) {
        rawTcpSocket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        rawTcpSocket.destroy();
        return;
      }

      wss.handleUpgrade(req, rawTcpSocket, head, (ws) => {
        setupAuthenticatedSocket(
          ws as AuthenticatedSocket,
          authResult.user,
          authResult.tokenExpiresAt
        );
      });
    })
    .catch((err) => {
      console.error("WS upgrade error:", err);
      rawTcpSocket.write("HTTP/1.1 500 Internal Server Error\r\n\r\n");
      rawTcpSocket.destroy();
    });
});

// heart beat interval every 30s to clean up dropped / zombie connections
const heartbeatInterval = setInterval(() => {
  const now = Date.now();
  for (const client of wss.clients) {
    const socket = client as AuthenticatedSocket;

    if (socket.tokenExpiresAt && now >= socket.tokenExpiresAt) {
      socket.close(4001, "Session expired");
      continue;
    }

    if (!socket.isAlive) {
      socket.terminate();
      continue;
    }
    socket.isAlive = false;
    socket.ping();
  }
}, 30_000);

wss.on("close", () => {
  clearInterval(heartbeatInterval);
});

initWsPubSub((payload) => {
  if (payload.kind === "board_event") {
    roomManager.broadcast(payload.boardId, {
      type: payload.type,
      boardId: payload.boardId,
      userId: payload.actorUserId,
      data: payload.data,
    });
    return;
  }

  if (payload.kind === "user_notification") {
    roomManager.sendToUser(payload.userId, {
      type: "notification:new",
      notification: payload.notification,
    });
    return;
  }

  if (payload.kind === "ephemeral_board_event") {
    roomManager.broadcast(
      payload.boardId,
      payload.message,
      payload.excludeConnectionId
    );
    return;
  }

  if (payload.kind === "force_leave_org") {
    roomManager.evictUserFromBoards(payload.userId, payload.boardIds);
  }
});

httpServer.listen(env.WS_PORT, "0.0.0.0", () => {
  console.log(
    `Flowboard websocket & internal push server listening on 0.0.0.0:${env.WS_PORT}`
  );
});
