import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { authenticateWsConnection } from "./src/auth";
import { handleBoardMessage } from "./src/boardEvents";
import { env } from "./src/config/env";
import { handleInternalHttpRequest } from "./src/internalHandler";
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
  user: PresenceUser
): void {
  socket.userId = user.id;
  socket.user = user;
  socket.joinedBoards = new Set<string>();
  socket.isAlive = true;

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
        roomManager.broadcast(boardId, {
          type: "user_left",
          boardId,
          userId: socket.userId,
        });
      }
    }
  });

  socket.on("error", (err) => {
    console.error(`Websocket error for user ${socket.userId}:`, err);
  });
}

httpServer.on("upgrade", (req, rawTcpSocket, head) => {
  void authenticateWsConnection(req)
    .then((user) => {
      if (!user) {
        rawTcpSocket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        rawTcpSocket.destroy();
        return;
      }

      wss.handleUpgrade(req, rawTcpSocket, head, (ws) => {
        setupAuthenticatedSocket(ws as AuthenticatedSocket, user);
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
  for (const client of wss.clients) {
    const socket = client as AuthenticatedSocket;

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

httpServer.listen(env.WS_PORT, "0.0.0.0", () => {
  console.log(
    `Flowboard websocket & internal push server listening on 0.0.0.0:${env.WS_PORT}`
  );
});
