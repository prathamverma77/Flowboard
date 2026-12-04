import type {RawData} from "ws";
import { canAccessBoard } from "./auth";
import { roomManager } from "./roomManager";
import type {
    AuthenticatedSocket,
    BoardMutationEventType,
    ClientToServerMessage,
} from './types'

const MUTATION_EVENTS = new Set<BoardMutationEventType>({
    "board:updated",
    "section:create",
    "section:updated",
    "section:deleted",
    "issue:created",
    "issue:updated",
    "issue:moved",
    "issue:delete",
    "comment:created",
    "comment:updated",
    "comment:deleted",
});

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
}