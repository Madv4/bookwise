import { randomUUID } from 'node:crypto';
import { RateLimitError } from '@bookwise/shared';
import { redis } from './config.js';
const slidingWindow = `
local now = redis.call('TIME')
local ms = now[1] * 1000 + math.floor(now[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ms - ARGV[1])
local count = redis.call('ZCARD', KEYS[1])
if count >= tonumber(ARGV[2]) then return 0 end
redis.call('ZADD', KEYS[1], ms, ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[1])
return 1`;
export async function rateLimit(key: string, limit: number, windowMs = 60000) {
  const allowed = await redis.eval(slidingWindow, 1, `rate:${key}`, windowMs, limit, randomUUID());
  if (allowed !== 1) throw new RateLimitError(Math.ceil(windowMs / 1000));
}
