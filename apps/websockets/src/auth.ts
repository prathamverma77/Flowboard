import {IncomingMessage} from "node:http";
import jwt from "jsonwebtoken";
import {prisma} from "db";

//MUST BE MATCHING JWT_SECRET 
const JWT_SECRET = process.env.JWT_SECRET; 

export function verifyWToken(req: IncomingMessage): string | null{
    try {
        const requestUrl = req.url || "/";
        const url = new URL(requestUrl, "http://localhost");
        const token = url.searchParams.get("token");

        if(!token) {
            return null;
        }

        const decoded = jwt.verify(token, JWT_SECRET) as {userId?: string};
        return typeof decoded.userId === "string" ? decoded.userId : null;
    } catch {
        return null;
    }
}