import rateLimit from "express-rate-limit";
import {RedisStore, type RedisReply} from "rate-limit-redis";
import { getRedisClient, getRateLimitRedisClient } from "../lib/redis";

function buildStore(prefix: string) {
    const redis = getRedisClient();
    if(!redis) {
        return undefined;
    }

    return new RedisStore({
        prefix,
        sendCommand: (command: string, ...args: string[]) =>
            redis.call(command,...args) as Promise<RedisReply>,
    });
}



export const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, //15 mins
    limit: 20, //max 20 auth req per IP per 15m window
    standardHeaders: "draft-8",
    legacyHeaders: false,
    passOnStoreError: true,
    store: buildStore("rl:auth:"),
    message: {error: "Too many auth attempts, please try again later"},
});

//Tighter limit for endpoints that trigger outbound emails
export const otpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: false,
    passOnStoreError: true,
    store: buildStore("rl:otp:"),
    message: {error: "Too many OTP requests, please wait 15 minutes"},
});

export const apiLimiter = rateLimit({
    windowMs: 60 * 1000, //1 min
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    passOnStoreError:true,
    store:buildStore("rl:api:"),
    message: {error: "Too many requests, please slow down"},
});

function buildStore(prefix: string) {
    const redis = getRateLimitRedisClient();
    if(!redis) {
        return undefined;
    }

    return new RedisStore({
        prefix,
        sendCommand: (command: string, ...args: string[])=>
            redis.call(command, ...args) as Promise<RedisReply>,
    });
}