import { logger, redis } from '../../config.js';
export async function invalidateAnalytics(tenantId: string) {
  try {
    await redis.incr(`analytics-version:${tenantId}`);
  } catch (err) {
    logger.warn(
      { err, tenantId },
      'Analytics invalidation failed; five-minute TTL bounds staleness',
    );
  }
}
