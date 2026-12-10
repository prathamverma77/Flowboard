import { prisma, type ActivityAction, type Prisma } from "db";
import { meta } from "zod/v4/core";

interface LogActivityInput {
    boardId: string;
    userId: string;
    action: ActivityAction;
    issueId?: string;
    metadata?: Prisma.InputJsonValue;
}

export async function logActivity ({
    boardId,
    userId,
    action,
    issueId,
    metadata,
}: LogActivityInput): Promise<void> {
    try {
        await prisma.activityLog.create({
            data: {
                boardId,
                userId,
                action,
                issueId,
                metadata,
            },
        });
    } catch (err) {
        // audit logging should never crash the user's primary action
        console.error("Activity log failed:", err);
    }
}