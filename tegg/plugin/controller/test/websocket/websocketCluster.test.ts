import { strict as assert } from 'node:assert';
import { setTimeout as sleep } from 'node:timers/promises';

import { mm } from '@eggjs/mock';
import { describe, it, beforeAll, afterAll } from 'vite-plus/test';
import WebSocket from 'ws';
import type { ClientOptions } from 'ws';

import { getFixtures } from '../utils.ts';

function requestUrl(app: ReturnType<typeof mm.cluster>, pathname: string) {
  return app.httpRequest().get(pathname).url.replace(/^http/, 'ws');
}

function createJSONReceiver(socket: WebSocket) {
  const messages: any[] = [];
  const waiters: Array<{ resolve: (value: any) => void; reject: (error: Error) => void }> = [];
  let failure: Error | undefined;

  function fail(error: Error) {
    failure ??= error;
    while (waiters.length) {
      waiters.shift()!.reject(failure);
    }
  }

  socket.on('message', (data) => {
    const message = JSON.parse((data as Buffer).toString('utf8'));
    const waiter = waiters.shift();
    if (waiter) {
      waiter.resolve(message);
      return;
    }
    messages.push(message);
  });
  socket.once('error', fail);
  socket.once('close', () => fail(new Error('websocket closed before message')));

  return {
    next() {
      if (messages.length) {
        return Promise.resolve(messages.shift());
      }
      if (failure) {
        return Promise.reject(failure);
      }
      return new Promise((resolve, reject) => {
        waiters.push({ resolve, reject });
      });
    },
  };
}

async function receiveClose(socket: WebSocket): Promise<{ code: number; reason: string }> {
  return await new Promise((resolve) => {
    socket.once('close', (code, reason) => {
      resolve({
        code,
        reason: reason.toString(),
      });
    });
  });
}

/**
 * Connect, and collect the messages from the start.
 *
 * `app.ready()` resolves when the master reports `egg-ready`. A worker registers its upgrade handler
 * when the same message reaches it, which can be a moment later. Until then it answers the handshake
 * like a plain GET request, with status 200, so connect again.
 */
async function connect(url: string, options?: ClientOptions, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (true) {
    const socket = new WebSocket(url, options);
    const receiver = createJSONReceiver(socket);
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('open', resolve);
        socket.once('error', reject);
      });
      return { socket, receiver };
    } catch (error) {
      if ((error as Error).message !== 'Unexpected server response: 200' || Date.now() > deadline) {
        throw error;
      }
      await sleep(20);
    }
  }
}

async function closeClient(socket: WebSocket) {
  if (socket.readyState === WebSocket.CLOSED) {
    return;
  }
  await new Promise<void>((resolve) => {
    socket.once('close', () => resolve());
    socket.close();
  });
}

async function waitForStreamCloseEvent(app: ReturnType<typeof mm.cluster>, name: string, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const res = await app
      .httpRequest()
      .get(`/apps/websocket-stream-events/${name}`)
      .set('connection', 'close')
      .expect(200);
    if (res.body.event) {
      return res.body.event;
    }
    await sleep(20);
  }
  assert.fail(`stream close event ${name} should be stored before timeout`);
}

describe('plugin/controller/test/websocket/websocketCluster.test.ts', () => {
  let app: ReturnType<typeof mm.cluster>;
  beforeAll(async () => {
    app = mm.cluster({
      baseDir: getFixtures('apps/controller-app'),
      workers: 2,
      // The tests poll for events that only one of the workers knows. Windows leaves the choice of the
      // worker to the system by default, which can pick the same one every time.
      opt: { env: { ...process.env, NODE_CLUSTER_SCHED_POLICY: 'rr' } },
    });
    await app.ready();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  it('should handle websocket controller in cluster', async () => {
    const entries = await Promise.all(
      [1, 2, 3, 4].map((index) => {
        return connect(requestUrl(app, `/ws/echo/cluster-${index}?name=bar&tag=${index}`));
      }),
    );
    const clients = entries.map((entry) => entry.socket);
    try {
      const readyMessages = await Promise.all(entries.map((entry) => entry.receiver.next()));
      assert.equal(readyMessages.length, 4);
      for (const [index, ready] of readyMessages.entries()) {
        assert.equal(ready.type, 'ready');
        assert.equal(ready.id, `cluster-${index + 1}`);
        assert.equal(ready.name, 'bar');
        assert.deepEqual(ready.tags, [String(index + 1)]);
        assert.equal(ready.path, `/ws/echo/cluster-${index + 1}`);
        assert.equal(typeof ready.pid, 'number');
      }

      clients.forEach((socket, index) => socket.send(`hello-${index}`));
      const echoMessages = await Promise.all(entries.map((entry) => entry.receiver.next()));
      for (const [index, echo] of echoMessages.entries()) {
        assert.equal(echo.type, 'echo');
        assert.equal(echo.data, `hello-${index}`);
        assert.equal(echo.pid, readyMessages[index].pid);
      }
    } finally {
      await Promise.all(clients.map((socket) => closeClient(socket)));
    }
  });

  it('should handle websocket stream params in cluster', async () => {
    const entries = await Promise.all(
      [1, 2, 3, 4].map((index) => {
        return connect(requestUrl(app, `/ws/stream/stream-${index}?name=bar`));
      }),
    );
    const clients = entries.map((entry) => entry.socket);
    try {
      const readyMessages = await Promise.all(entries.map((entry) => entry.receiver.next()));
      assert.equal(readyMessages.length, 4);
      for (const [index, ready] of readyMessages.entries()) {
        assert.equal(ready.type, 'ready');
        assert.equal(ready.id, `stream-${index + 1}`);
        assert.equal(ready.name, 'bar');
        assert.equal(typeof ready.pid, 'number');
      }

      clients.forEach((socket, index) => socket.send(`stream-${index}`));
      const echoMessages = await Promise.all(entries.map((entry) => entry.receiver.next()));
      for (const [index, echo] of echoMessages.entries()) {
        assert.equal(echo.type, 'stream');
        assert.equal(echo.data, `stream-${index}`);
        assert.equal(echo.pid, readyMessages[index].pid);
      }
    } finally {
      await Promise.all(clients.map((socket) => closeClient(socket)));
    }
  });

  it('should handle websocket fetch controller in cluster', async () => {
    const { socket, receiver } = await connect(requestUrl(app, '/ws-fetch/cluster-fetch?name=bar&tag=cluster'), {
      headers: { 'x-client-id': 'cluster-fetch-client' },
    });
    try {
      const connection = await receiver.next();
      assert.equal(connection.type, 'connection');
      assert.equal(connection.header, 'cluster-fetch-client');
      assert.equal(connection.path, '/ws-fetch/cluster-fetch');
      assert.equal(typeof connection.pid, 'number');

      const open = await receiver.next();
      assert.equal(open.type, 'open');
      assert.equal(open.path, '/ws-fetch/cluster-fetch');
      assert.equal(open.pid, connection.pid);

      socket.send(
        JSON.stringify({
          content: 'cluster-first',
        }),
      );
      const first = await receiver.next();
      assert.equal(first.type, 'data');
      assert.equal(first.phase, 1);
      assert.equal(first.id, 'cluster-fetch');
      assert.equal(first.name, 'bar');
      assert.deepEqual(first.tags, ['cluster']);
      assert.equal(first.header, 'cluster-fetch-client');
      assert.equal(first.path, '/ws-fetch/cluster-fetch');
      assert.equal(first.content, 'cluster-first');
      assert.equal(first.pid, connection.pid);
      assert.deepEqual(await receiver.next(), {
        type: 'data',
        phase: 2,
        id: 'cluster-fetch',
        content: 'cluster-first',
        pid: first.pid,
      });
      assert.equal(socket.readyState, WebSocket.OPEN);

      socket.send(
        JSON.stringify({
          content: 'cluster-broken',
          error: true,
          pipeline: true,
        }),
      );
      const beforeError = await receiver.next();
      assert.equal(beforeError.type, 'data');
      assert.equal(beforeError.phase, 1);
      assert.equal(beforeError.content, 'cluster-broken');
      assert.equal(beforeError.pid, connection.pid);
      const error = await receiver.next();
      assert.deepEqual(error, {
        type: 'error',
        message: 'fetch error: cluster-broken',
        header: 'cluster-fetch-client',
        path: '/ws-fetch/cluster-fetch',
        pid: connection.pid,
      });
      assert.equal(socket.readyState, WebSocket.OPEN);

      const closePromise = receiveClose(socket);
      socket.send(
        JSON.stringify({
          content: 'cluster-done',
          close: true,
        }),
      );
      const closeData = await receiver.next();
      assert.equal(closeData.type, 'data');
      assert.equal(closeData.phase, 1);
      assert.equal(closeData.content, 'cluster-done');
      assert.equal(closeData.pid, connection.pid);
      assert.deepEqual(await receiver.next(), {
        type: 'data',
        phase: 2,
        id: 'cluster-fetch',
        content: 'cluster-done',
        pid: closeData.pid,
      });
      assert.deepEqual(await closePromise, {
        code: 1000,
        reason: 'server done',
      });
    } finally {
      await closeClient(socket);
    }
  });

  it('should serialize websocket fetch messages on the same connection in cluster', async () => {
    const { socket, receiver } = await connect(requestUrl(app, '/ws-fetch/cluster-serial'));

    try {
      const connection = await receiver.next();
      const open = await receiver.next();
      assert.equal(open.pid, connection.pid);

      socket.send(
        JSON.stringify({
          content: 'first',
          delayMs: 60,
        }),
      );
      socket.send(
        JSON.stringify({
          content: 'second',
          delayMs: 5,
        }),
      );

      const messages = [await receiver.next(), await receiver.next(), await receiver.next(), await receiver.next()];
      assert.deepEqual(
        messages.map((message) => `${message.content}:${message.phase}`),
        ['first:1', 'first:2', 'second:1', 'second:2'],
      );
      assert.deepEqual(new Set(messages.map((message) => message.pid)), new Set([connection.pid]));
      assert.equal(socket.readyState, WebSocket.OPEN);
    } finally {
      await closeClient(socket);
    }
  });

  it('should destroy only the closed connection websocket fetch streams in cluster', async () => {
    const [{ socket: firstSocket, receiver: firstMessages }, { socket: secondSocket, receiver: secondMessages }] =
      await Promise.all([
        connect(requestUrl(app, '/ws-fetch/cluster-cleanup-first')),
        connect(requestUrl(app, '/ws-fetch/cluster-cleanup-second')),
      ]);

    try {
      await Promise.all([firstMessages.next(), firstMessages.next(), secondMessages.next(), secondMessages.next()]);

      firstSocket.send(
        JSON.stringify({
          content: 'hold',
          holdOpen: true,
          observeClose: true,
          pipeline: true,
        }),
      );
      secondSocket.send(
        JSON.stringify({
          content: 'complete',
          delayMs: 20,
          observeClose: true,
        }),
      );

      assert.equal((await firstMessages.next()).phase, 1);
      assert.equal((await secondMessages.next()).phase, 1);
      await closeClient(firstSocket);

      const secondPhase2 = await secondMessages.next();
      assert.equal(secondPhase2.phase, 2);
      assert.equal(secondPhase2.content, 'complete');

      assert.equal(
        await waitForStreamCloseEvent(app, 'ws-fetch-stream-close-cluster-cleanup-first-hold'),
        'false:true',
      );
      assert.equal(
        await waitForStreamCloseEvent(app, 'ws-fetch-source-close-cluster-cleanup-first-hold'),
        'false:true',
      );
      assert.equal(
        await waitForStreamCloseEvent(app, 'ws-fetch-stream-close-cluster-cleanup-second-complete'),
        'true:true',
      );
    } finally {
      await Promise.all([closeClient(firstSocket), closeClient(secondSocket)]);
    }
  });
});
