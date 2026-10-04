import { fork, type ChildProcess } from 'node:child_process';
import { mkdirSync, openSync, closeSync } from 'node:fs';
import { resolve } from 'node:path';
import { connect } from 'node:net';
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export default async function setup() {
  const children: ChildProcess[] = [];
  mkdirSync('work', { recursive: true });
  const log = openSync('work/phase9-e2e-services.log', 'w');
  async function stop() {
    for (const child of children.reverse()) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
      if (child.connected) child.send('shutdown');
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        exited,
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            child.kill('SIGKILL');
            resolve();
          }, 5000);
        }),
      ]);
      if (timer) clearTimeout(timer);
      await exited;
    }
    closeSync(log);
  }
  try {
    for (const [name, port, path] of [
      ['api', 4100, '/ready'],
      ['worker', 4101, '/health'],
      ['web', 3100, '/'],
    ] as const) {
      const occupied = await new Promise<boolean>((resolve) => {
        const socket = connect(port, '127.0.0.1');
        socket.once('connect', () => {
          socket.destroy();
          resolve(true);
        });
        socket.once('error', () => resolve(false));
      });
      if (occupied)
        throw new Error('E2E port ' + port + ' is occupied; refusing to reuse another process');
      const child = fork(resolve('scripts/e2e-service.mjs'), [name], {
        env: process.env,
        execArgv: [],
        stdio: ['ignore', log, log, 'ipc'],
      });
      children.push(child);
      const deadline = Date.now() + 120000;
      let ready = false;
      while (Date.now() < deadline) {
        if (child.exitCode !== null || child.signalCode !== null)
          throw new Error(name + ' exited during setup; see work/phase9-e2e-services.log');
        try {
          ready = (
            await fetch('http://127.0.0.1:' + port + path, { signal: AbortSignal.timeout(5000) })
          ).ok;
        } catch {
          ready = false;
        }
        if (ready) break;
        await pause(300);
      }
      if (!ready) throw new Error(name + ' did not become ready; see work/phase9-e2e-services.log');
    }
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}
