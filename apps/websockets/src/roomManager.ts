import { WebSocket } from "ws";
import type { AuthenticatedSocket, ServerToClientMessage, PresenceUser } from "./types";


class RoomManager {
    //boardId -> set of connected sockets viewing that board
    private rooms = new Map<string, Set<AuthenticatedSocket>>();

    //userId -> all active sockets for that user (for global notifications)
    private userSockets = new Map<string, Set<AuthenticatedSocket>>();

    registerUserSocket(socket: AuthenticatedSocket): void {
        let sockets = this.userSockets.get(socket.userId);
        if(!sockets) {
            sockets = new Set<AuthenticatedSocket>();
            this.userSockets.set(socket.userId, sockets);
        }
        sockets.add(socket);
    }

    unregisterUserSocket(socket: AuthenticatedSocket): void{
        const sockets = this.userSockets.get(socket.userId);
        if(!sockets) {
            return;
        }

        sockets.delete(socket);
        if(sockets.size === 0) {
            this.userSockets.delete(socket.userId);
        }
    }
    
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

    //returns deduplicated list of online PresenceUser objects currently in a board room
    getOnlineUsers(boardId: string): PresenceUser[] {
        const room = this.rooms.get(boardId);
        if(!room){
            return [];
        }
        const uniqueUsers = new Map<string, PresenceUser>();
        for(const client of room) {
            if(!uniqueUsers.has(client.user.id)) {
                uniqueUsers.set(client.user.id, client.user);
            }
        }

        return Array.from(uniqueUsers.values());
    }

    //sends a typed message to a single socket safely
    send(socket: AuthenticatedSocket, message: ServerToClientMessage): void {
        if(socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(message));
        }
    }

    //sends a typed message to every open tab belonging to a specific user
    sendToUser(userId: string, message: ServerToClientMessage): void {
        const sockets = this.userSockets.get(userId);
        if(!sockets) {
            return;
        }

        const payload = JSON.stringify(message);
        for(const client of sockets) {
            if(client.readyState === WebSocket.OPEN) {
                client.send(payload);
            }
        }
    }

    //brodcasts a typed message to everyone in a board room (optionally excluding sender)
    broadcast(
        boardId: string,
        message: ServerToClientMessage,
        exclude?: AuthenticatedSocket | string
    ): void {
        const room = this.rooms.get(boardId);
        if(!room){
            return ;
        }

        const payload = JSON.stringify(message);
        for(const client of room) {
            const isExcluded =
                typeof exclude === "string"
                    ? client.connectionId === exclude
                    : client === exclude;

            if(!isExcluded && client.readyState === WebSocket.OPEN){
                client.send(payload);
            }
        }
    }

    evictUserFromBoards(userId: string, boardIds: string[]): void {
        const sockets = this.userSockets.get(userId);
        if(!sockets) {
            return;
        }

        for(const boardId of boardIds) {
            for(const socket of sockets) {
                if(!socket.joinedBoards.has(boardId)) continue;

                const {wentOffline} = this.leaveRoom(boardId, socket);
                this.send(socket, {
                    type: "error",
                    message: "Your access to this workspace was revoked",
                });

                if(wentOffline) {
                    this.broadcast(boardId, {
                        type: "user_left",
                        boardId,
                        userId,
                    });
                }
            }
        }
    }
}

export const roomManager = new RoomManager();