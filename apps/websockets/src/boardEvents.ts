import type {RawData} from "ws";
import { canAccessBoard } from "./auth";
import { roomManager } from "./roomManager";
import type {
    AuthenticatedSocket,
    BoardMutationEventType,
    ClientToServerMessage,
} from './types'

const MUTATION_EVENTS = new Set<BoardMutationEventType>([
    "board:updated",
    "section:created",
    "section:updated",
    "section:deleted",
    "issue:created",
    "issue:updated",
    "issue:moved",
    "issue:deleted",
    "comment:created",
    "comment:updated",
    "comment:deleted",
]);

function isValidMessage(payload: unknown): payload is ClientToServerMessage {
    if(!payload || typeof payload !== "object") {
        return false;
    }
    const msg = payload as Record<string, unknown>;
    return typeof msg.type === "string" && typeof msg.boardId === "string" && msg.boardId.length > 0;
}

export async function handleBoardMessage (
    socket: AuthenticatedSocket,
    rawData: RawData
): Promise<void> {
    let parsed: unknown;
    
    try {
        parsed = JSON.parse(rawData.toString());
    } catch {
        roomManager.send(socket, {
            type: "error",
            message: "Invalid JSON payload",
        });
        return;
    }

    if(!isValidMessage(parsed)) {
        roomManager.send(socket, {
            type:"error",
            message:"Message must include valid 'type' and 'boardId'",
        });
        return; 
    }

    // 1 Join board room 
    if(parsed.type === "join_board") {
        const allowed = await canAccessBoard(socket.userId, parsed.boardId);
        if(!allowed) {
            roomManager.send(socket, {
                type: "error",
                message:"Access denied to this board",
            });
            return;
        }

        const {isFirstConnectionForUser} = roomManager.joinRoom(parsed.boardId, socket);

        //send full online user list to the joining socket
        roomManager.send(socket, {
            type: "room_state",
            boardId: parsed.boardId,
            users: roomManager.getOnlineUsers(parsed.boardId),
        });

        //notify other peers only if this user wasn't already online in another tab
        if(isFirstConnectionForUser) {
            roomManager.broadcast(
                parsed.boardId,
                {
                    type:"user_joined",
                    boardId: parsed.boardId,
                    userId: socket.userId,
                },
                socket
            );
        }
        return;
    }

    // 2 leave board room explicitly (e.g route navigation in SPA)
    if(parsed.type === "leave_board") {
        const {wentOffline} = roomManager.leaveRoom(parsed.boardId, socket);

        if(wentOffline) {
            roomManager.broadcast(
                parsed.boardId,
                {
                    type:"user_left",
                    boardId: parsed.boardId,
                    userId: socket.userId,
                },
                socket
            );
        }
        return;
    }


    // 3 relay kanban mutations
    if(MUTATION_EVENTS.has(parsed.type)) {
        // prevent emitting the events to a board the socket hasn't joined authorized
        if(!socket.joinedBoards.has(parsed.boardId)) {
            roomManager.send(socket, {
                type: "error",
                message: "Must join board before broadcasting events",
            });
            return;
        }

        //Brodcast to every other client in the room 
        roomManager.broadcast(
            parsed.boardId,
            {
                type: parsed.type,
                boardId: parsed.boardId,
                userId: socket.userId,
                data: parsed.data,
            },
            socket
        );
        return;
    }

    roomManager.send(socket, {
        type: "error",
        message: `Unsupported event type ${String((parsed as {type?: unknown}).type)}`,
    });
}