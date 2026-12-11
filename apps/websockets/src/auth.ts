import type {IncomingMessage} from "node:http";
import jwt from "jsonwebtoken";
import {prisma} from "db";
import { env } from "./config/env";
import type { PresenceUser } from "./types";



//MUST BE MATCHING JWT_SECRET 
// const JWT_SECRET = process.env.JWT_SECRET || "flowboard_jwt_secret_dev_123"; 

export function verifyWsToken(req: IncomingMessage): string | null{
    try {
        const requestUrl = req.url || "/";
        const url = new URL(requestUrl, "http://localhost");
        const token = url.searchParams.get("token");

        if(!token) {
            return null;
        }

        const decoded = jwt.verify(token, env.JWT_SECRET) as {userId?: string};
        return typeof decoded.userId === "string" ? decoded.userId : null;
    } catch {
        return null;
    }
}


//Verifies the WS token and loads rich user profile once on handshake
//Prevents stale nmaes/avatart without hitting Postgres on every broadcast

export async function authenticateWsConnection(
    req: IncomingMessage
): Promise<PresenceUser | null> {
    const userId = verifyWsToken(req);
    if(!userId) {
        return null;
    }

    try {
        const user = await prisma.user.findUnique({
            where: {id: userId},
            select: {
                id: true,
                email: true,
                name: true,
                avatarUrl: true,
            },
        });
        return user;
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
