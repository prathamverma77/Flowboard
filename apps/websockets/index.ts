import { WebSocketServer } from "ws";

const server = new WebSocketServer({ port: 3002 });

const ROOMS: any = {};

server.on("connection", (socket) => {
    socket.on("message", (data) => {
        const parsedData = JSON.parse(data.toString());

        if (parsedData.type === "join") {
            const boardId = parsedData.data.boardId;
            if (!ROOMS[boardId]) {
                ROOMS[boardId] = [];
            }
            const newUserId = Math.random();
            ROOMS[boardId].push({ userId: newUserId, socket: socket });

            for (let i = 0; i < ROOMS[boardId].length; i++) {
                const user = ROOMS[boardId][i];
                user.socket.send(
                    JSON.stringify({
                        type: "join",
                        userId: newUserId,
                    })
                );
            }

            socket.send(
                JSON.stringify({
                    type: "initial_state",
                    users: ROOMS[boardId]
                        .filter((x: any) => x.userId != newUserId)
                        .map((u: any) => u.userId),
                })
            );
        }
    });

    socket.on("close", () => {
        Object.entries(ROOMS).forEach(([roomId, users]: [string, any]) => {
            const userExists = users.find((u: any) => u.socket == socket);
            if (userExists) {
                ROOMS[roomId] = users.filter((x: any) => x.socket != socket);
                ROOMS[roomId].forEach(({ socket }: any) =>
                    socket.send(
                        JSON.stringify({
                            type: "leave",
                            userId: userExists.userId,
                        })
                    )
                );
            }
        });
    });
});

console.log("ws server started on port 3002");
