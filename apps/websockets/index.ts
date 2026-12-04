import { WebSocket, WebSocketServer } from "ws";
import { verifyWsToken } from "./src/auth";
import { handleBoardMessage } from "./src/boardEvents";
import { roomManager } from "./src/roomManager";
import type { AuthenticatedSocket } from "./src/types";


const PORT= Number(process.env.WS_PORT) || 3002;
const server = new WebSocketServer ({port: PORT});

server.on("connection", (rawSocket, req) =>{
    const userId = verifyWsToken(req);

    if(!userId) {
        rawSocket.close(4001, "Unauthorized: Missing or invalid JWT token");
        return;
    }

    const socket = rawSocket as AuthenticatedSocket;
    socket.userId = userId;
    socket.joinedBoards = new Set<string>();
    socket.isAlive = true;

    socket.on("pong", () => {
        socket.isAlive =  true;
    });

    socket.on("message", (data) => {
        void handleBoardMessage(socket,data);
    });

    socket.on("close", () => {
        const leftRooms = roomManager.leaveAllRooms(socket);
        for(const {boardId, wentOffline} of leftRooms) {
            if(wentOffline) {
                roomManager.broadcast(boardId, {
                    type: "user_left",
                    boardId,
                    userId: socket.userId,
                });
            }
        }
    });

    socket.on("error",(err) => {
        console.error(`Websocket error for user ${socket.userId}:`, err);
    });
});



// heart beat interval every 30s to clean up dropped / zombie connections

const heartbeatInterval = setInterval(() => {
    for(const client of server.clients) {
        const socket = client as AuthenticatedSocket;

        if(!socket.isAlive) {
            socket.terminate();
            continue;
        }
        socket.isAlive = false;
        socket.ping();
    }
    }, 30_000);

    server.on("close", () => {
        clearInterval(heartbeatInterval);
    });

console.log(`Flowboard websocket server started on port ${PORT}`);