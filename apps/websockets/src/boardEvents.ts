import type {RawData} from "ws";
import { canAccessBoard } from "./auth";
import { isWsRedisEnabled, publishWsPubSub } from "./lib/redis";
import { roomManager } from "./roomManager";
import type {
    AuthenticatedSocket,
    ClientToServerMessage,
    ServerToClientMessage,
} from './types'

async function relayEphemeral(
    boardId: string,
    socket: AuthenticatedSocket,
    message: ServerToClientMessage
): Promise<void> {
    if(isWsRedisEnabled()) {
        const published = await publishWsPubSub({
            kind: "ephemeral_board_event",
            boardId,
            excludeConnectionId: socket.connectionId,
            message,
        });
        if(published) return;
    }
    roomManager.broadcast(boardId, message, socket);
}


function isValidBaseMessage (
    payload: unknown
): payload is {type: string; boardId: string} & Record<string, unknown>{
    if(!payload || typeof payload !== "object") {
        return false;
    }
    const msg = payload as Record<string, unknown>;
    return (
        typeof msg.type === "string" &&
        typeof msg.boardId === "string" &&
        msg.boardId.length > 0
    );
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

    if(!isValidBaseMessage(parsed)) {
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
            await relayEphemeral(
                parsed.boardId,
                socket,
                {
                    type:"user_joined",
                    boardId: parsed.boardId,
                    user: socket.user,
                }
            );
        }
        return;
    }

    // 2 leave board room explicitly (e.g route navigation in SPA)
    if(parsed.type === "leave_board") {
        const {wentOffline} = roomManager.leaveRoom(parsed.boardId, socket);

        if(wentOffline) {
            await relayEphemeral(
                parsed.boardId,
                socket,
                {
                    type:"user_left",
                    boardId: parsed.boardId,
                    userId: socket.userId,
                }
            );
        }
        return;
    }


    // Require room membership for any board collaboration event below
    if(!socket.joinedBoards.has(parsed.boardId)) {
        roomManager.send(socket, {
            type: "error",
            message: "Must join board before sending board events",
        });
        return;
    }

    // 3 Ephemeral event: card currently being dragged
    if(parsed.type === "issue:dragging") {
        const msg = parsed as Extract<ClientToServerMessage, {type: "issue:dragging"}>;
        if(
            typeof msg.issueId !== "string" ||
            !msg.issueId ||
            typeof msg.isDragging !== "boolean"
        ) {
            roomManager.send(socket, {
                type: "error",
                message: "issue:dragging requires string 'issueId' and boolean 'isDragging'",
            });
            return;
        }

        // Broadcast to every other client in the room
        await relayEphemeral(
            msg.boardId,
            socket,
            {
                type: "issue:dragging",
                boardId: msg.boardId,
                issueId: msg.issueId,
                isDragging: msg.isDragging,
                user: socket.user,
            }
        );
        return;
    }

    // 4 Ephemeral event: teammate typing a comment inside an issue
    if(parsed.type === "comment:typing") {
        const msg = parsed as Extract<ClientToServerMessage, {type: "comment:typing"}>;
        if(
            typeof msg.issueId !== "string" ||
            !msg.issueId ||
            typeof msg.isTyping !== "boolean"
        ) {
            roomManager.send(socket, {
                type: "error",
                message: "comment:typing requires string 'issueId' and boolean 'isTyping'",
            });
            return;
        }

        await relayEphemeral(
            msg.boardId,
            socket,
            {
                type: "comment:typing",
                boardId: msg.boardId,
                issueId: msg.issueId,
                isTyping: msg.isTyping,
                user: socket.user,
            }
        );
        return;
    }

    // 5 Block client-initiated DB mutation spoofing or unknown events
    roomManager.send(socket, {
        type: "error",
        message: `Unsupported or server-only event type: ${parsed.type}`,
    });
}