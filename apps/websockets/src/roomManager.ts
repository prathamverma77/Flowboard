import { WebSocket } from "ws";
import type { AuthenticatedSocket, ServerToClientMessage } from "./types";


class RoomManager {
    //boardId -> set of connected sockets viewing that board
    private rooms = new Map<string, Set<AuthenticatedSocket>>();



    joinRoom(boardId: string, socket: AuthenticatedSocket): {isFirstConnectionForUser: boolean} 
    {
        let room = this.rooms.get(boardId);
        if(!room) {
            room = new Set<AuthenticatedSocket>();
            this.rooms.set(boardId, room);
        }

        const alreadyInRoom = Array.from(room).some((client) => client.userId === socket.userId && client !== socket);

        room.add(socket);
        socket.joinedBoards.add(boardId);
        return {isFirstConnectionForUser: !alreadyInRoom};
    }
}