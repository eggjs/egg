import { strict as assert } from 'node:assert';
import { EventEmitter, once } from 'node:events';
import type { Server } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import os from 'node:os';

import { afterAll, beforeAll, describe, it, vi } from 'vite-plus/test';

const servers = vi.hoisted(() => [] as Server[]);

// real servers, only recorded so the test can close them
vi.mock('node:http', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:http')>();
  return {
    ...original,
    createServer(handler: any) {
      const server = original.createServer(handler);
      servers.push(server);
      return server;
    },
  };
});

// Under `--no-isolate` (the root `test` script), modules that earlier test files
// evaluated stay cached in this worker. Load app.ts after a reset so it binds the
// mocked `node:http`, and reset again at the end so later files get the real module.
let startAppWorker: typeof import('../src/worker_protocol/app.ts').startAppWorker;
beforeAll(async () => {
  vi.resetModules();
  ({ startAppWorker } = await import('../src/worker_protocol/app.ts'));
});
afterAll(() => {
  vi.resetModules();
});

async function getFreePort() {
  const server = createServer().listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

describe.runIf(os.platform() === 'linux')('test/debug-port-reuse-port.test.ts', () => {
  it('lets reusePort workers share a separate debug server port', async () => {
    const port = await getFreePort();
    const debugPort = await getFreePort();
    let killed = false;

    // two workers, as in worker_threads mode where nothing else shares the handle
    for (const workerId of [1, 2]) {
      const app = new EventEmitter() as any;
      app.config = { cluster: { listen: { port }, separateDebugServer: true } };
      app.options = {};
      app.ready = (callback: (err?: Error) => void) => callback();
      app.callback = () => (_req: unknown, res: { end(): void }) => res.end();
      app.close = () => {};
      startAppWorker(
        app,
        { reusePort: true, debugPort },
        {
          workerId,
          send() {},
          kill() {
            killed = true;
          },
          gracefulExit() {},
          on() {},
        },
      );
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
    const listening = servers.filter((server) => server.listening).length;
    servers.forEach((server) => server.close());
    assert.equal(killed, false);
    assert.equal(listening, 4);
  });
});
