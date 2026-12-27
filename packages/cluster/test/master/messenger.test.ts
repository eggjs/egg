import { scheduler } from 'node:timers/promises';

import { mm, type MockApplication } from '@eggjs/mock';
import { describe, it, afterEach, vi } from 'vite-plus/test';

import { cluster } from '../utils.ts';

const waitOptions = { timeout: 10000, interval: 50 };

let app: MockApplication;

// Without a callback, a message to a master that has already exited is an unhandled error of the whole run.
function sendToMaster(message: object): Promise<void> {
  return new Promise((resolve, reject) => {
    app.proc.send(message, (err: Error | null) => (err ? reject(err) : resolve()));
  });
}

afterEach(mm.restore);

describe('Messenger', () => {
  afterEach(() => app.close());

  // FIXME: flaky test on windows, The latest test that might've caused the error is "parent -> app/agent"
  it.skipIf(process.platform === 'win32')('parent -> app/agent', async () => {
    app = cluster('apps/messenger');
    // app.debug();

    await app.ready();

    await sendToMaster({
      action: 'parent2app',
      data: 'parent -> app',
      to: 'app',
    });
    await sendToMaster({
      action: 'parent2agent',
      data: 'parent -> agent',
      to: 'agent',
    });

    await vi.waitFor(() => {
      app.expect('stdout', /parent -> agent/);
      app.expect('stdout', /parent -> app/);
    }, waitOptions);
  });

  it('should app <-> agent', async () => {
    app = cluster('apps/messenger');
    // app.debug();
    await app.ready();

    await vi.waitFor(() => app.expect('stdout', /app -> agent/), waitOptions);
    // app.expect('stdout', /agent -> app/);
    // app.expect('stdout', /app: agent2appbystring/);
    // app.expect('stdout', /agent: app2agentbystring/);
  });

  it.skip('should send multi app worker', async () => {
    app = cluster('apps/send-to-multiapp', { workers: 4 });
    // app.debug();
    await app.ready();
    await scheduler.wait(1000);
    app.expect('stdout', /\d+ '?got'?/);
  });

  it('sendTo should work', async () => {
    app = cluster('apps/messenger');
    // app.debug();
    await app.ready();
    // app.proc.on('message', console.log);
    await vi.waitFor(() => {
      app.expect('stdout', /app sendTo agent done/);
      app.expect('stdout', /agent sendTo agent done/);
      app.expect('stdout', /app sendTo app done/);
      app.expect('stdout', /agent sendTo app done/);
    }, waitOptions);
  });

  // it('egg-script exit', async () => {
  //   app = {
  //     close: async () => {
  //       await scheduler.wait(1);
  //     },
  //   } as any;
  //   const appDir = path.join(__dirname, 'fixtures/apps/script-start');
  //   const errLogPath = path.join(appDir, 'stderr.log');
  //   const errFd = fs.openSync(errLogPath, 'w+');
  //   const p = cp.fork(path.join(appDir, 'start-server.js'), {
  //     stdio: [
  //       'ignore',
  //       'ignore',
  //       errFd,
  //       'ipc',
  //     ],
  //   });
  //   let masterPid;
  //   p.on('message', msg => {
  //     masterPid = msg;
  //   });
  //   await scheduler.wait(10000);
  //   process.kill(masterPid);
  //   process.kill(p.pid);
  //   fs.closeSync(errFd);
  //   const stderr = fs.readFileSync(errLogPath).toString();
  //   assert(!/channel closed/.test(stderr));
  // });
});
