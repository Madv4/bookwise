import { readEnv } from '@bookwise/shared';
import { pino } from 'pino';
import { Redis } from 'ioredis';
export const env = readEnv();
export const logger = pino({
  level: env.LOG_LEVEL,
  redact: [
    'req.headers.authorization',
    'req.headers.cookie',
    'password',
    'token',
    'secret',
    'err.body',
  ],
});
export const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: true });
redis.on('error', (error) => logger.error({ error: error.message }, 'Redis connection failed'));
