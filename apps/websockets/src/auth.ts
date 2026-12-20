import type {IncomingMessage} from "node:http";
import jwt from "jsonwebtoken";
import {prisma} from "db";
import { env } from "./config/env";
import type { PresenceUser } from "./types";



//MUST BE MATCHING JWT_SECRET 
// const JWT_SECRET = process.env.JWT_SECRET || "flowboard_jwt_secret_dev_123"; 

export function verifyWsTokenDetails(
    req: IncomingMessage
): { userId: string; tokenExpiresAt?: number } | null {
    try {
        const requestUrl = req.url || "/";
        const url = new URL(requestUrl, "http://localhost");
        const token = url.searchParams.get("token");

        if(!token) {
            return null;
        }

        const decoded = jwt.verify(token, env.JWT_SECRET) as {
            userId?: unknown;
            exp?: unknown;
        };
        if (typeof decoded.userId !== "string" || !decoded.userId) {
            return null;
        }

        return {
            userId: decoded.userId,
            tokenExpiresAt:
                typeof decoded.exp === "number" ? decoded.exp * 1000 : undefined,
        };
    } catch {
        return null;
    }
}

export function verifyWsToken(req: IncomingMessage): string | null {
    return verifyWsTokenDetails(req)?.userId ?? null;
}


//Verifies the WS token and loads rich user profile once on handshake
//Prevents stale nmaes/avatart without hitting Postgres on every broadcast

export async function authenticateWsConnection(
    req: IncomingMessage
): Promise<{ user: PresenceUser; tokenExpiresAt?: number } | null> {
    const verified = verifyWsTokenDetails(req);
    if(!verified) {
        return null;
    }

    try {
        const user = await prisma.user.findUnique({
            where: {id: verified.userId},
            select: {
                id: true,
                email: true,
                name: true,
                avatarUrl: true,
            },
        });
        if (!user) {
            return null;
        }
        return { user, tokenExpiresAt: verified.tokenExpiresAt };
    } catch(err) {
        console.error("WS user lookup failed:", err);
        return null;
    }
}

export async function canAccessBoard(userId: string, boardId: string): Promise<boolean>{
    try {
        const board = await prisma.board.findUnique({
            where: {id: boardId},
            select:  {orgId: true},
        });

        if(!board) {
            return false;
        }

        const membership = await prisma.membership.findUnique({
            where: {
                userId_orgId:  {
                    userId,
                    orgId: board.orgId,
                },
            },
            select: {id:true},
        });
        return Boolean(membership);
    } catch(err) {
        console.error("Board access check failed", err);
        return false;
    }
}
