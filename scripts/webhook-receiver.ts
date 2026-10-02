import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { verifyGateway } from '../packages/db/src/gateway-signature.js';

export function createWebhookReceiver(
  secret: string,
  print: (event: unknown) => void = console.log,
  failFirst = 0,
) {
  if (secret.length < 32)
    throw new Error('Set WEBHOOK_SECRET to the secret shown once when creating your endpoint');
  const seen = new Map<string, number>();
  let requests = 0;
  return createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/events') {
      res.writeHead(404).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        const buffer = Buffer.from(chunk);
        size += buffer.length;
        if (size > 65536) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(buffer);
      }
      const body = Buffer.concat(chunks);
      const signature = req.headers['x-bookwise-signature'];
      const timestamp = req.headers['x-bookwise-timestamp'];
      if (
        typeof signature !== 'string' ||
        typeof timestamp !== 'string' ||
        !signature.startsWith('sha256=') ||
        !verifyGateway(body, timestamp, signature.slice(7), secret)
      ) {
        res.writeHead(401).end('Invalid signature');
        return;
      }
      const event: unknown = JSON.parse(body.toString('utf8'));
      if (!event || typeof event !== 'object' || !('id' in event) || typeof event.id !== 'string') {
        res.writeHead(400).end('Missing event ID');
        return;
      }
      requests++;
      if (requests <= failFirst) {
        res.writeHead(503).end('Simulated receiver failure');
        return;
      }
      for (const [id, time] of seen) if (Date.now() - time > 86400000) seen.delete(id);
      if (!seen.has(event.id)) {
        print(event);
        seen.set(event.id, Date.now());
      }
      if (seen.size > 10000) seen.delete(seen.keys().next().value!);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
    } catch {
      if (!res.headersSent) res.writeHead(400).end('Invalid event');
      else res.destroy();
    }
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.WEBHOOK_RECEIVER_PORT ?? 4010);
  const failFirst = Number(process.env.WEBHOOK_FAIL_FIRST ?? 0);
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !Number.isInteger(failFirst) ||
    failFirst < 0 ||
    failFirst > 8
  )
    throw new Error('Invalid receiver port or failure count');
  const server = createWebhookReceiver(process.env.WEBHOOK_SECRET ?? '', console.log, failFirst);
  server.listen(port, process.env.WEBHOOK_RECEIVER_HOST ?? '127.0.0.1', () =>
    console.log(`Local webhook receiver listening on port ${port}; POST /events`),
  );
  process.on('SIGINT', () => server.close());
  process.on('SIGTERM', () => server.close());
}
