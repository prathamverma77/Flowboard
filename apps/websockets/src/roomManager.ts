import { WebSocket } from "ws";
import type { AuthenticatedSocket, ServerToClientMessage } from "./types";


class RoomManager {
    //boardId -> set of connected sockets viewing that board
    private rooms = new Map<string, Set<AuthenticatedSocket>>();

    
  /**
   * Adds a socket to a board room.
   * Returns `isFirstConnectionForUser` = true only if this user wasn't already
   * present in the room (e.g. from another browser tab).
   */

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

    /**
   * Removes a socket from a specific board room and cleans up empty rooms.
   * Returns `wentOffline` = true only if the user has no other open tabs in this room.
   */
    leaveRoom(boardId: string, socket:AuthenticatedSocket): {wentOffline: boolean}{
        socket.joinedBoards.delete(boardId);

        const room = this.rooms.get(boardId);
        if(!room){
            return {wentOffline: false};
        }
        room.delete(socket);

        if(room.size === 0) {
            this.rooms.delete(boardId);
            return {wentOffline: true};
        }

        const stillHasTabOpen = Array.from(room).some(
            (client) => client.userId === socket.userId
        );

        return {wentOffline: !stillHasTabOpen};
    }

    //removes a disconnecting socket from eveery board room it had joined
    leaveAllRooms(socket: AuthenticatedSocket): Array<{boardId: string; wentOffline: boolean}> {
        const results: Array<{boardId: string; wentOffline: boolean}> = [];
        const boardsToLeave = Array.from(socket.joinedBoards);

        for(const boardId of boardsToLeave) {
            const {wentOffline} = this.leaveRoom(boardId, socket);
            results.push({boardId, wentOffline});
        }
        return results;
    }

    //returns deduplicated list of onoline userIds currently in a board room
    getOnlineUsers(boardId: string): string[] {
        const room = this.rooms.get(boardId);
        if(!room){
            return [];
        }
        const uniqueUserIds = new Set<string>();
        for(const client of room) {
            uniqueUserIds.add(client.userId);
        }

        return Array.from(uniqueUserIds);
    }

    //sends a typed message to a single socket safely
    send(socket: AuthenticatedSocket, message: ServerToClientMessage): void {
        if(socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(message));
        }
    }

    //brodcasts a typed message to everyone in a board room (optionally excluding sender)
    broadcast(
        boardId: string,
        message: ServerToClientMessage,
        excludeSocket?: AuthenticatedSocket
    ): void {
        const room = this.rooms.get(boardId);
        if(!room){
            return ;
        }

        const payload = JSON.stringify(message);
        for(const client of room) {
            if(client !== excludeSocket && client.readyState === WebSocket.OPEN){
                client.send(payload);
            }
        }
    }
}

export const roomManager = new RoomManager();