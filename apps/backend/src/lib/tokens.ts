import crypto from "node:crypto";
import jwt  from "jsonwebtoken";
import { prisma } from "db";
import { env } from "../config/env";
import type { Response } from "express";

export const REFRESH_COOKIE_NAME = "flowboard_refresh_token";
const ACCESS_TOKEN_TTL = "15m";
const REFRESH_TOKEN_DAYS = 7;


export function hashToken(rawToken: string): string {
    return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function signAccessToken(userId: string): string{
    return jwt.sign({userId}, env.JWT_SECRET, {expiresIn: ACCESS_TOKEN_TTL});
}

export async function issueSessionTokens(userId: string, res: Response): Promise<string> {
    const accessToken = signAccessToken(userId);
    const rawRefreshToken = jwt.sign (
        {userId, jti: crypto.randomUUID()},
        env.REFRESH_SECRET,
        {expiresIn: `${REFRESH_TOKEN_DAYS}d`}
    );

    const expiresAt = new Date (
        Date.now() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000
    );

    await prisma.refreshToken.deleteMany({
        where: {userId, expiresAt: {lt: new Date()}},
    });
    
    await prisma.refreshToken.create({
        data: {
            tokenHash: hashToken(rawRefreshToken),
            userId,
            expiresAt,
        },
    });

    res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, {
        httpOnly: true,
        secure: env.COOKIE_SECURE,
        sameSite: env.COOKIE_SECURE ? "none" : "lax",
        expires: expiresAt,
        path: "/",
    });
    return accessToken;
}

export function clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE_NAME, {
        httpOnly: true,
        secure: env.COOKIE_SECURE,
        sameSite: env.COOKIE_SECURE ? "none" : "lax",
        path: "/",
    });
}