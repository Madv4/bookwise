import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { requireFeature, type TenantDb } from '@bookwise/db';
import { RateLimitError } from '@bookwise/shared';
import { z } from 'zod';
import { redis } from '../../config.js';
const windowScript = `
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - 60000)
local count = redis.call('ZCARD', KEYS[1])
local allowed = 0
if count < tonumber(ARGV[1]) then
  redis.call('ZADD', KEYS[1], now, ARGV[2])
  redis.call('PEXPIRE', KEYS[1], 60000)
  count = count + 1
  allowed = 1
end
local first = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
local reset = now + 60000
if first[2] then reset = tonumber(first[2]) + 60000 end
return {allowed, math.max(0, tonumber(ARGV[1]) - count), math.ceil(reset / 1000), math.max(1, math.ceil((reset - now) / 1000))}`;
// Phase 8's API-key authentication must call this only after validating key ownership and scopes.
export async function enforceApiLimit(
  db: TenantDb,
  tenantId: string,
  keyId: string,
  res: { setHeader(name: string, value: string | number): unknown },
) {
  const { limits } = await requireFeature(db, tenantId, 'api');
  const [allowed, remaining, reset, retry] = z
    .tuple([z.number(), z.number(), z.number(), z.number()])
    .parse(
      await redis.eval(
        windowScript,
        1,
        `api-rate:${tenantId}:${keyId}`,
        limits.apiRequestsPerMinute,
        randomUUID(),
      ),
    );
  res.setHeader('X-RateLimit-Limit', limits.apiRequestsPerMinute);
  res.setHeader('X-RateLimit-Remaining', remaining);
  res.setHeader('X-RateLimit-Reset', reset);
  if (!allowed) {
    res.setHeader('Retry-After', retry);
    throw new RateLimitError(retry);
  }
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  const periodStart = DateTime.now().setZone(tenant.timezone).startOf('month').toJSDate();
  await db.usageCounter.upsert({
    where: { tenantId_metric_periodStart: { tenantId, metric: 'API_REQUESTS', periodStart } },
    create: { tenantId, metric: 'API_REQUESTS', periodStart, count: 1 },
    update: { count: { increment: 1 } },
  });
}
