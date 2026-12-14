import { getRedisClient, isRedisReady } from "./redis";

const BOARDS_CACHE_TTL_SEC = 120;
const MEMBERSHIP_CACHE_TTL_SEC = 300;

export function orgBoardsCacheKey(orgId: string): string{
    return `boards:org:${orgId}`;
}

export function membershipCacheKey(userId: string, orgId: string): string{
    return `membership:${userId}:${orgId}`;
}

export async function cacheGetJson<T>(key: string): Promise<T | null>{
    const redis = getRedisClient();
    if(!redis || !isRedisReady()) return null;

    try{
        const raw = await redis.get(key);
        return raw ? (JSON.parse(raw) as T): null;
    } catch {
        return null;
    }
}

export async function cacheSetJson(
    key: string,
    value: unknown,
    ttlSeconds: number
): Promise<void> {
    const redis = getRedisClient();
    if(!redis || !isRedisReady()) return;

    try {
        // EX = expire automatically after ttl seconds
        await redis.set(key, JSON.stringify(value), "EX", ttlSeconds);
    } catch {
        //fail-open: cache write failure should never break an api response
    }
}

export async function invalidateOrgBoardsCache(orgId: string): Promise<void> {
    const redis = getRedisClient();
    if(!redis || !isRedisReady())return;

    try{
        await redis.del(orgBoardsCacheKey(orgId));
    } catch {
        //ignore transient cache delete error
    }
}

export async function invalidateMembershipCache(
    userId: string,
    orgId: string,
): Promise<void> {
    const redis = getRedisClient();
    if(!redis || !isRedisReady()) return;

    try {
        await redis.del(membershipCacheKey(userId, orgId));
    } catch {
        //ignore trasient cache delete error
    }
} 

export {BOARDS_CACHE_TTL_SEC, MEMBERSHIP_CACHE_TTL_SEC};