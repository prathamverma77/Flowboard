import Redis from "ioredis";
import { env } from "../config/env";

let client: Redis | null = null;

let rateLimitClient: Redis | null = null;

/**
 * Returns the shared Redis client if REDIS_URL is configured, or null otherwise.
 * Callers should gracefully fall back to DB/memory when null or offline.
 */
export function getRedisClient(): Redis | null {
  if (!env.REDIS_URL) {
    return null;
  }

  if (!client) {
    client = new Redis(env.REDIS_URL, {
      // Avoid hanging HTTP requests if Redis is temporarily down
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: false,
      retryStrategy(times) {
        return Math.min(times * 200, 3000);
      },
    });

    client.on("connect", () => {
      console.log("Backend connected to Redis");
    });

    client.on("error", (err) => {
      console.error("Backend Redis error:", err.message);
    });
  }

  return client;
}

export function isRedisReady(): boolean {
  return client?.status === "ready";
}


export function getRateLimitRedisClient(): Redis | null {
  if(!env.REDIS_URL){
    return null;
  }

  if(!rateLimitClient) {
    rateLimitClient = new Redis(env.REDIS_URL, {
      enableOfflineQueue: true,
      maxRetriesPerRequest: 2,
      retryStrategy(times) {
        return Math.min(times * 200, 3000);
      },
    });

    rateLimitClient.on("error", (err) => {
      console.error("Backend rate-limit Redis error:", err.message);
    });
  }

  return rateLimitClient;
}