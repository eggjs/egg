import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import net from 'node:net';

import { ip } from 'address';
import { afterEach, describe, it, vi } from 'vite-plus/test';

import { detectFreePort } from '../src/utils/detect_free_port.ts';

describe.skipIf(!ip())('test/detect-free-port.test.ts', () => {
  let occupied: net.Server | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    if (occupied) {
      occupied.close();
      await once(occupied, 'close');
      occupied = undefined;
    }
  });

  // The system chooses `port` the first time that a server asks for a free port on the external address.
  function chooseOnce(port: number) {
    const { listen } = net.Server.prototype as unknown as { listen: (...args: unknown[]) => net.Server };
    let chosen = false;
    vi.spyOn(net.Server.prototype, 'listen').mockImplementation(function (this: net.Server, ...args: unknown[]) {
      if (!chosen && args[0] === 0 && args[1] === ip()) {
        chosen = true;
        args[0] = port;
      }
      return listen.apply(this, args);
    });
    return () => chosen;
  }

  it('should not return a port that is only in use on the loopback address', async () => {
    occupied = net.createServer();
    occupied.listen(0, '127.0.0.1');
    await once(occupied, 'listening');
    const { port } = occupied.address() as net.AddressInfo;
    const isChosen = chooseOnce(port);

    assert.notEqual(await detectFreePort(), port);
    assert(isChosen());
  });

  it('should not return a port that is used later', async () => {
    const port = await detectFreePort();
    const isChosen = chooseOnce(port);

    assert.notEqual(await detectFreePort([port]), port);
    assert(isChosen());
  });

  it('should reject when it is not possible to listen', async () => {
    const error = Object.assign(new Error('listen EPERM'), { code: 'EPERM' });
    vi.spyOn(net.Server.prototype, 'listen').mockImplementation(function (this: net.Server) {
      process.nextTick(() => this.emit('error', error));
      return this;
    });

    await assert.rejects(detectFreePort(), error);
  });
});
