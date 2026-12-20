interface RateLimitResult {
  limited: boolean;
  count: number;
  limit: number;
}

const memoryBuckets = new Map<string, { count: number; resetAt: number }>();

function getRedisConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return { url, token };
}

/**
 * Global rate limiter backed by Upstash Redis (INCR + EXPIRE).
 * Falls back to process-local memory when Redis env vars are absent.
 */
export async function checkRateLimit(input: {
  bucket: string;
  ip: string;
  limit: number;
  windowSeconds: number;
}): Promise<RateLimitResult> {
  const windowIndex = Math.floor(Date.now() / (input.windowSeconds * 1000));
  const key = `pocketpass:rl:${input.bucket}:${input.ip}:${windowIndex}`;
  const redis = getRedisConfig();

  if (redis) {
    try {
      const incrRes = await fetch(redis.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${redis.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(["INCR", key]),
        cache: "no-store",
      });
      if (incrRes.ok) {
        const data = (await incrRes.json()) as { result?: number };
        const count = Number(data.result ?? 1);
        if (count === 1) {
          await fetch(redis.url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${redis.token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(["EXPIRE", key, String(input.windowSeconds + 5)]),
            cache: "no-store",
          });
        }
        return { limited: count > input.limit, count, limit: input.limit };
      }
    } catch {
      // Fall through to in-memory bucket if Redis is transiently unreachable
    }
  }

  const now = Date.now();
  const existing = memoryBuckets.get(key);
  if (!existing || now > existing.resetAt) {
    memoryBuckets.set(key, { count: 1, resetAt: now + input.windowSeconds * 1000 });
    return { limited: false, count: 1, limit: input.limit };
  }
  existing.count += 1;
  return { limited: existing.count > input.limit, count: existing.count, limit: input.limit };
}

export function getClientIp(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}
