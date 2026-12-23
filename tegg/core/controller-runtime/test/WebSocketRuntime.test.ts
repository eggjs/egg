import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { TeggScope } from '@eggjs/tegg-types';
import { describe, it } from 'vite-plus/test';

import {
  WebSocketEventStream,
  type WebSocketRoute,
  matchWebSocketRoute,
} from '../src/lib/impl/websocket/WebSocketRuntime.ts';

function socketFixture() {
  return Object.assign(new EventEmitter(), { readyState: 1, send() {}, close() {} });
}

describe('WebSocket transport compatibility', () => {
  it('delivers pending errors once before close and discards unhandled data', async () => {
    const socket = socketFixture();
    const events = new WebSocketEventStream(socket);
    await events.next();
    await events.next();
    const first = new Error('already delivered');
    const waiting = events.next();
    socket.emit('error', first);
    assert.deepEqual((await waiting).value, { type: 'error', error: first });
    const second = new Error('pending');
    socket.emit('message', Buffer.from('discard on close'));
    socket.emit('error', second);
    socket.emit('error', second);
    socket.emit('close', 1006, Buffer.alloc(0));
    assert.equal(events.closed, true);
    const remaining = [];
    for await (const event of events) remaining.push(event);
    assert.deepEqual(remaining, [
      { type: 'error', error: second },
      { type: 'error', error: second },
      { type: 'close', code: 1006, reason: Buffer.alloc(0) },
    ]);
    assert.equal(events.droppedMessageCount, 1);
    assert.equal(socket.listenerCount('error'), 0);
  });

  it('runs stream cleanup in the dispatching app scope even when another app emits close', () => {
    const socket = socketFixture();
    const events = new WebSocketEventStream(socket);
    const owner = TeggScope.createBag();
    const other = TeggScope.createBag();
    let observed: ReturnType<typeof TeggScope.current>;
    TeggScope.run(owner, () =>
      events.onSocketClose(() => {
        observed = TeggScope.current();
      }),
    );
    TeggScope.run(other, () => socket.emit('close', 1000, Buffer.alloc(0)));
    assert.equal(observed, owner);
    events.dispose();
  });

  it('unsubscribes on early disposal', async () => {
    const socket = socketFixture();
    const events = new WebSocketEventStream(socket);
    socket.emit('error', new Error('pending'));
    events.dispose();
    assert.equal((await events.next()).done, true);
    assert.equal(socket.listenerCount('error'), 0);
    assert.equal(socket.listenerCount('close'), 0);
  });

  it('matches IPv6 hostnames without widening explicit ports or reordering routes', () => {
    const route = (host?: string) => ({ host, regexp: /^\/ws$/, keys: [] }) as unknown as WebSocketRoute<object>;
    const port = route('[::1]:8443');
    const host = route('[::1]');
    const fallback = route();
    const match = (value: string) => matchWebSocketRoute([port, host, fallback], '/ws', value)?.route;
    assert.equal(match('[::1]:8443'), port);
    assert.equal(match('[::1]:8080'), host);
    assert.equal(match('[::1]'), host);
    assert.equal(match('[::2]:8443'), fallback);
    assert.equal(matchWebSocketRoute([host, port], '/ws', '[::1]:8443')?.route, host);
  });
});
