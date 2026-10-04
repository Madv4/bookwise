// Test-only process entry point. IPC is available only to the parent runner; no shutdown HTTP route.
import { createServer } from 'node:http';
import { resolve } from 'node:path';
let close;
if (process.argv[2] === 'web') {
  const { default: next } = await import('../apps/web/node_modules/next/dist/server/next.js');
  const app = next({ dev: true, dir: resolve('apps/web'), hostname: '127.0.0.1', port: 3100 });
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  await new Promise((resolve) => server.listen(3100, '127.0.0.1', resolve));
  close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await app.close();
  };
} else if (process.argv[2] === 'api') {
  await import('../apps/api/dist/index.js');
  close = async () => {
    process.emit('SIGTERM');
  };
} else if (process.argv[2] === 'worker') {
  await import('../apps/worker/dist/index.js');
  close = async () => {
    process.emit('SIGTERM');
  };
} else {
  throw new Error('Unknown E2E service');
}
process.on('message', async (message) => {
  if (message === 'shutdown') {
    await close();
    process.disconnect();
  }
});
