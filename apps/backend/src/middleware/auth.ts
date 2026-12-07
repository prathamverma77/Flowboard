import type { Request, Response, NextFunction } from "express";  
import jwt from "jsonwebtoken";
import { env } from "../config/env";

const JWT_SECRET = process.env.JWT_SECRET || "flowboard_jwt_secret_dev_123";

// Extend express Request type to include userId
export interface AuthRequest extends Request {
    userId?: string;
}

export function authMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
    // 1. Extract authorization header format: "Bearer <token>"
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
            error: "missing or invalid authorization token"
        });
    }

    const token = authHeader.split(" ")[1];
    if (!token) {
        return res.status(401).json({
            error: "missing or invalid authorization token"
        });
    }

    try {
        // 2. Verify signature and expiration
        const decoded = jwt.verify(token, env.JWT_SECRET) as { userId: string };

        // 3. Attach userId so downstream route handlers know who the user is 
        req.userId = decoded.userId;
        next();
    } catch (err) {
        return res.status(401).json({
            error: "invalid or expired token"
        });
    }
}
