import rateLimit from "express-rate-limit";

export const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, //15 mins
    limit: 20, //max 20 auth req per IP per 15m window
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {error: "Too many auth attempts, please try again later"},
});

export const apiLimiter = rateLimit({
    windowMs: 60 * 1000, //1 min
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {error: "Too many requests, please slow down"},
});