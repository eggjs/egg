import assert from 'node:assert';
import { once } from 'node:events';
import { IncomingMessage, type Server } from 'node:http';
import { type AddressInfo, Socket } from 'node:net';
import path from 'node:path';

import { TeggScope } from '@eggjs/tegg-types';
import { describe, it, beforeAll, afterAll, beforeEach } from 'vite-plus/test';
import { createWebSocketStream, WebSocket } from 'ws';

import { ServiceWorkerApp } from '../../src/ServiceWorkerApp.ts';
import { getWebSocketTestEvents } from '../fixtures/websocket/WebSocketController.ts';

describe('standalone/service-worker/test/websocket/websocket.test.ts', () => {
  let app: ServiceWorkerApp;
  let server: Server;
  let port: number;
  let fetchCloseEvents: string[];
  let fetchStreamCloseEvents: string[];

  beforeAll(async () => {
    app = new ServiceWorkerApp(path.join(import.meta.dirname, '../fixtures/websocket'));
    server = await app.serve();
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app?.destroy();
  });

  beforeEach(() => {
    const events = TeggScope.run(app.app.scopeBag, getWebSocketTestEvents);
    fetchCloseEvents = events.close;
    fetchStreamCloseEvents = events.streamClose;
    fetchCloseEvents.length = 0;
    fetchStreamCloseEvents.length = 0;
  });

  it('isolates two apps sharing controllers and closes upgraded connections on destroy', async () => {
    const second = new ServiceWorkerApp(path.join(import.meta.dirname, '../fixtures/websocket'));
    const listener = await second.serve();
    const otherPort = (listener.address() as AddressInfo).port;
    const first = createClient('/ws/echo/first');
    const other = new WebSocket('ws://127.0.0.1:' + otherPort + '/ws/echo/second');
    try {
      const [one, two] = await Promise.all([waitJSONMessage(first), waitJSONMessage(other)]);
      assert.equal(one.id, 'first');
      assert.equal(two.id, 'second');
      const closed = waitClose(other);
      await second.destroy();
      await closed;
      assert.equal(first.readyState, WebSocket.OPEN);
    } finally {
      await closeClient(first);
      if (other.readyState !== WebSocket.CLOSED) {
        other.terminate();
        await second.destroy();
      }
    }
  });

  it('completes an upgrade if the socket closed before event dispatch', async () => {
    const socket = new Socket();
    const request = new IncomingMessage(socket);
    request.url = '/ws/echo/closed';
    request.method = 'GET';
    request.headers.host = 'localhost';
    const closed = once(socket, 'close');
    socket.destroy();
    await closed;

    const event = { type: 'websocket', request, socket, head: Buffer.alloc(0) };
    await app.handleEvent(event);
    assert.equal(socket.listenerCount('close'), 0);
  });

  it('waits for asynchronous close hooks on shutdown', async () => {
    const second = new ServiceWorkerApp(path.join(import.meta.dirname, '../fixtures/websocket'));
    const listener = await second.serve();
    const otherPort = (listener.address() as AddressInfo).port;
    const events = TeggScope.run(second.app.scopeBag, getWebSocketTestEvents);
    const socket = new WebSocket('ws://127.0.0.1:' + otherPort + '/ws-fetch/shutdown');
    try {
      const queue = createJSONMessageQueue(socket);
      await queue.nextMany(2);
    } finally {
      await second.destroy();
    }
    assert.ok(events.close.some((event) => event.startsWith('shutdown:')));
    assert.deepStrictEqual(fetchCloseEvents, []);
  });

  it('should handle websocket controller in standalone service worker', async () => {
    const ws = createClient('/ws/echo/123?name=tegg&tag=a&tag=b', {
      'x-client-id': 'standalone-client',
    });
    const ready = await waitJSONMessage(ws);

    assert.deepStrictEqual(ready, {
      type: 'ready',
      id: '123',
      name: 'tegg',
      tags: ['a', 'b'],
      header: 'standalone-client',
      url: '/ws/echo/123?name=tegg&tag=a&tag=b',
      path: '/ws/echo/123',
      sameSocket: true,
    });

    ws.send('hello');
    const echo = await waitJSONMessage(ws);
    assert.deepStrictEqual(echo, {
      type: 'echo',
      data: 'hello',
    });

    await closeClient(ws);
  });

  it('should handle websocket stream controller in standalone service worker', async () => {
    const ws = createClient('/ws/stream/stream-id?name=stream-name');
    const input = createWebSocketStream(ws);
    const messages: unknown[] = [];
    const done = new Promise<void>((resolve, reject) => {
      input.on('data', (data) => {
        messages.push(JSON.parse((data as Buffer).toString('utf8')));
        if (messages.length === 2) {
          resolve();
        }
      });
      input.on('error', reject);
    });

    await waitOpen(ws);
    input.write('first');
    await done;

    assert.deepStrictEqual(messages, [
      {
        type: 'ready',
        id: 'stream-id',
        name: 'stream-name',
      },
      {
        type: 'stream',
        data: 'first',
      },
    ]);

    input.end();
    await closeClient(ws);
  });

  it('should handle optional websocket path parameters in standalone service worker', async () => {
    const ws = createClient('/ws/optional');
    assert.deepStrictEqual(await waitJSONMessage(ws), {
      type: 'optional',
      id: null,
    });
    await closeClient(ws);
  });

  it('should allow standalone websocket middleware to short circuit', async () => {
    const ws = createClient('/ws/middleware-short-circuit');
    assert.deepStrictEqual(await waitJSONMessage(ws), {
      type: 'middleware',
      path: '/ws/middleware-short-circuit',
    });
    assert.equal(ws.readyState, WebSocket.OPEN);
    await closeClient(ws);
  });

  it('should close timed out standalone websocket controller methods', async () => {
    const ws = createClient('/ws/timeout');
    await waitOpen(ws);
    assert.deepStrictEqual(await waitCloseInfo(ws), {
      code: 1011,
      reason: 'Internal Server Error',
    });
  });

  it('should reject malformed and unmatched standalone websocket routes', async () => {
    await assert.rejects(() => waitOpen(createClient('/ws/echo/%E0%A4%A')), /Unexpected server response: 400/);
    await assert.rejects(() => waitOpen(createClient('/ws/not-found')), /Unexpected server response: 404/);
  });

  it('runs the error hook before close when a socket error arrives during a response', async () => {
    const socket = createClient('/ws-fetch/queued-error');
    const messages = createJSONMessageQueue(socket);
    await messages.nextMany(2);
    socket.send(JSON.stringify({ content: 'pending', holdOpen: true }));
    assert.equal((await messages.next()).phase, 1);
    await closeClient(socket);
    await waitFor(() => fetchCloseEvents.some((event) => event.startsWith('queued-error:')));
    assert.equal(fetchCloseEvents[0], 'error:while streaming');
    assert.equal(fetchCloseEvents.length, 2);
  });

  it('should handle websocket fetch connection lifecycle errors before closing', async () => {
    const socket = createClient('/ws-fetch/connection-error', {
      'x-client-id': 'connection-error-client',
    });
    const messages = createJSONMessageQueue(socket);
    const closePromise = waitClose(socket);

    assert.deepStrictEqual(await messages.next(), {
      type: 'error',
      message: 'fetch connection error',
      header: 'connection-error-client',
      path: '/ws-fetch/connection-error',
    });
    await closePromise;
    await waitFor(() => fetchCloseEvents.includes('connection-error:1011:Internal Server Error'));
  });

  it('should isolate two websocket fetch connections with interleaved responses in standalone service worker', async () => {
    const first = createClient('/ws-fetch/first?name=one&tag=a&tag=b', {
      'x-client-id': 'first-client',
    });
    const second = createClient('/ws-fetch/second?name=two&tag=c', {
      'x-client-id': 'second-client',
    });
    const firstMessages = createJSONMessageQueue(first);
    const secondMessages = createJSONMessageQueue(second);
    const firstInitialMessages = firstMessages.nextMany(2);
    const secondInitialMessages = secondMessages.nextMany(2);

    assert.deepStrictEqual(await firstInitialMessages, [
      {
        type: 'connection',
        header: 'first-client',
        path: '/ws-fetch/first',
      },
      {
        type: 'open',
        path: '/ws-fetch/first',
      },
    ]);
    assert.deepStrictEqual(await secondInitialMessages, [
      {
        type: 'connection',
        header: 'second-client',
        path: '/ws-fetch/second',
      },
      {
        type: 'open',
        path: '/ws-fetch/second',
      },
    ]);

    const arrivals: string[] = [];
    first.on('message', () => arrivals.push('first'));
    second.on('message', () => arrivals.push('second'));
    first.send(JSON.stringify({ content: 'slow', waitForPing: true }));
    const firstPhase1 = await firstMessages.next();
    second.send(JSON.stringify({ content: 'fast', close: true }));
    const secondPhase1 = await secondMessages.next();
    const secondPhase2 = await secondMessages.next();
    first.ping();
    const firstPhase2 = await firstMessages.next();

    assert.deepStrictEqual(arrivals, ['first', 'second', 'second', 'first']);
    assert.deepStrictEqual(
      [firstPhase1, secondPhase1, secondPhase2, firstPhase2],
      [
        {
          type: 'data',
          phase: 1,
          id: 'first',
          name: 'one',
          tags: ['a', 'b'],
          header: 'first-client',
          path: '/ws-fetch/first',
          content: 'slow',
        },
        {
          type: 'data',
          phase: 1,
          id: 'second',
          name: 'two',
          tags: ['c'],
          header: 'second-client',
          path: '/ws-fetch/second',
          content: 'fast',
        },
        {
          type: 'data',
          phase: 2,
          id: 'second',
          content: 'fast',
        },
        {
          type: 'data',
          phase: 2,
          id: 'first',
          content: 'slow',
        },
      ],
    );

    await waitClose(second);
    await waitFor(() => fetchCloseEvents.includes('second:1000:server done'));

    first.send(
      JSON.stringify({
        content: 'broken',
        error: true,
        pipeline: true,
      }),
    );
    assert.deepStrictEqual(await firstMessages.next(), {
      type: 'data',
      phase: 1,
      id: 'first',
      name: 'one',
      tags: ['a', 'b'],
      header: 'first-client',
      path: '/ws-fetch/first',
      content: 'broken',
    });
    assert.deepStrictEqual(await firstMessages.next(), {
      type: 'error',
      message: 'fetch error: broken',
      header: 'first-client',
      path: '/ws-fetch/first',
    });
    await closeClient(first);
  });

  it('should serialize websocket fetch messages on the same connection in standalone service worker', async () => {
    const socket = createClient('/ws-fetch/serial');
    const messages = createJSONMessageQueue(socket);
    await messages.nextMany(2);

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

    const responses = await messages.nextMany(4);
    assert.deepStrictEqual(
      responses.map((response) => `${response.content}:${response.phase}`),
      ['first:1', 'first:2', 'second:1', 'second:2'],
    );
    assert.equal(socket.readyState, WebSocket.OPEN);
    await closeClient(socket);
  });

  it('should destroy only the closed connection websocket fetch streams in standalone service worker', async () => {
    const first = createClient('/ws-fetch/cleanup-first');
    const second = createClient('/ws-fetch/cleanup-second');
    const firstMessages = createJSONMessageQueue(first);
    const secondMessages = createJSONMessageQueue(second);

    await Promise.all([firstMessages.nextMany(2), secondMessages.nextMany(2)]);

    first.send(
      JSON.stringify({
        content: 'hold',
        holdOpen: true,
        observeClose: true,
        pipeline: true,
      }),
    );
    second.send(
      JSON.stringify({
        content: 'complete',
        delayMs: 20,
        observeClose: true,
      }),
    );

    assert.equal((await firstMessages.next()).phase, 1);
    assert.equal((await secondMessages.next()).phase, 1);
    await closeClient(first);

    assert.deepStrictEqual(await secondMessages.next(), {
      type: 'data',
      phase: 2,
      id: 'cleanup-second',
      content: 'complete',
    });
    await waitFor(() => fetchStreamCloseEvents.includes('cleanup-first:hold:false:true'));
    await waitFor(() => fetchStreamCloseEvents.includes('source:cleanup-first:hold:false:true'));
    await waitFor(() => fetchStreamCloseEvents.includes('cleanup-second:complete:true:true'));

    await closeClient(second);
  });

  function createClient(path: string, headers?: Record<string, string>) {
    return new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
  }
});

function waitOpen(ws: WebSocket) {
  if (ws.readyState === WebSocket.OPEN) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
}

function waitJSONMessage(ws: WebSocket): Promise<any> {
  return new Promise((resolve, reject) => {
    ws.once('message', (data) => resolve(JSON.parse((data as Buffer).toString('utf8'))));
    ws.once('error', reject);
  });
}

function createJSONMessageQueue(ws: WebSocket) {
  const messages: any[] = [];
  const waiters: Array<(value: any) => void> = [];

  ws.on('message', (data) => {
    const message = JSON.parse((data as Buffer).toString('utf8'));
    const waiter = waiters.shift();
    if (waiter) {
      waiter(message);
      return;
    }
    messages.push(message);
  });

  return {
    next() {
      const message = messages.shift();
      if (message) {
        return Promise.resolve(message);
      }
      return new Promise<any>((resolve) => {
        waiters.push(resolve);
      });
    },
    async nextMany(count: number) {
      const result: any[] = [];
      while (result.length < count) {
        result.push(await this.next());
      }
      return result;
    },
  };
}

function waitClose(ws: WebSocket) {
  if (ws.readyState === WebSocket.CLOSED) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    ws.once('close', () => resolve());
  });
}

function waitCloseInfo(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once('close', (code, reason) =>
      resolve({
        code,
        reason: reason.toString(),
      }),
    );
  });
}

async function closeClient(ws: WebSocket) {
  if (ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
    return;
  }
  ws.close();
  await waitClose(ws);
}

async function waitFor(predicate: () => boolean) {
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert(predicate(), 'predicate should become true before timeout');
}
