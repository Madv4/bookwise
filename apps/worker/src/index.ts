import { createServer } from 'node:http';
import { readEnv } from '@bookwise/shared';
import { logger, cache, dispatchOutbox, startSchedules, closeRuntime } from './runtime.js';
const env = readEnv();
let closing = false;
const server = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url !== '/health') { res.statusCode = 404; res.end(JSON.stringify({ status: 'not_found' })); return; }
  try { await cache.ping(); res.statusCode = closing ? 503 : 200; res.end(JSON.stringify({ status: closing ? 'stopping' : 'ok' })); } catch { res.statusCode = 503; res.end(JSON.stringify({ status: 'unavailable' })); }
});
server.listen(env.WORKER_PORT, () =>
  logger.info({ port: env.WORKER_PORT }, 'Worker process started'),
);
const timer = setInterval(() => { void dispatchOutbox().catch(error => logger.error({ message: String(error) }, 'Outbox dispatch failed')); }, 1000);
void startSchedules().catch(error => logger.error({ message: String(error) }, 'Scheduler initialization failed'));
async function shutdown() { if (closing) return; closing = true; clearInterval(timer); server.close(); await closeRuntime(); }
process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
