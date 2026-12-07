import type {Request, Response, NextFunction} from "express";
import {Prisma} from "db";
import {ZodError} from "zod";
import { isForInStatement } from "typescript/unstable/ast";


export class AppError extends Error {
    statusCode: number;

    constructor(statusCode: number, message: string) {
        super(message);
        this.statusCode = statusCode;
    }
}

export function errorHandler(
    err: unknown,
    _req: Request,
    res: Response,
    _next: NextFunction
) {
    if(err instanceof AppError) {
        return res.status(err.statusCode).json({
            error: err.message
        });
    }

    if(err instanceof ZodError) {
        return res.status(400).json({
            error: err.issues[0]?.message || "Validation failed",
            details: err.issues.map((issues) => ({
                field: issues.path.join("."),
                message: issues.message,
            })),
        });
    }

    if(err instanceof Prisma.PrismaClientKnownRequestError) {
        if(err.code === "P2002") {
            return res.status(409).json({
                error: "Resource already exists"
            });
        }
        if(err.code === "P2025") {
            return res.status(409).json({
                error: "Record not found"
            });
        }
        if(err.code === "P2003") {
            return res.status(409).json({
                error: "Invalid related resource reference"
            });
        }
    }

    console.error("Unhandles backend error:", err);
    return res.status(500).json({
        error: "Internal server error"
    });
}