import { rawDb } from '@bookwise/db';
import { createApp } from './app.js';
import { env, logger, redis } from './config.js';
const server = createApp().listen(env.API_PORT, () =>
  logger.info({ port: env.API_PORT }, 'API listening'),
);
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  server.close(async () => {
    await Promise.allSettled([rawDb.$disconnect(), redis.quit()]);
    process.exitCode = 0;
  });
}
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
