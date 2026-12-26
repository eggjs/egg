import assert from 'node:assert/strict';
import path from 'node:path';

import { mm } from '@eggjs/mock';
import { Client as HttpClient, type Dispatcher } from 'undici';
import { describe, beforeAll, afterAll, it } from 'vite-plus/test';

describe('MCP stream proxy', () => {
  let app: ReturnType<typeof mm.cluster>;
  beforeAll(async () => {
    app = mm.cluster({
      baseDir: path.join(import.meta.dirname, 'fixtures/apps/mcp-tegg-controller'),
      workers: 2,
      // Windows can route all connections to one worker with its default scheduling policy.
      opt: { env: { ...process.env, NODE_CLUSTER_SCHED_POLICY: 'rr' } },
    });
    await app.ready();
  }, 30_000);
  afterAll(async () => {
    await app?.close();
  });

  it('should configure cluster client connect timeout', async () => {
    const response = await app.httpRequest().get('/cluster-options').expect(200);
    assert.deepEqual(response.body, {
      proxyConnectTimeout: 30000,
      usesAppClusterPort: true,
    });
  });

  function createConnections() {
    const endpoint = new URL(app.httpRequest().post('/mcp/stream').url);
    const connections: HttpClient[] = [];
    // Each connection stays on one Egg worker. Select other workers explicitly so
    // socket reuse cannot accidentally exercise only the local transport.
    async function connectWorker(exclude?: string) {
      for (let i = 0; i < 12; i++) {
        const client = new HttpClient(endpoint.origin);
        connections.push(client);
        const pid = await client.request({ method: 'GET', path: '/cluster-options' });
        await pid.body.dump();
        const worker = pid.headers['x-worker-pid'];
        assert(typeof worker === 'string');
        if (worker !== exclude) return { client, worker };
      }
      throw new Error('Could not connect to a second Egg worker');
    }
    const destroy = () => Promise.all(connections.map((client) => client.destroy()));
    return { endpoint, connectWorker, destroy };
  }

  it('finishes an SSE POST forwarded to a different worker', async () => {
    const { connectWorker, destroy } = createConnections();
    try {
      const owner = await connectWorker();
      const proxy = await connectWorker(owner.worker);
      const stream = await owner.client.request({
        method: 'GET',
        path: '/mcp/sse',
        headers: { accept: 'text/event-stream' },
        headersTimeout: 5000,
      });
      assert.equal(stream.statusCode, 200);
      let data = '';
      const iterator = stream.body[Symbol.asyncIterator]();
      while (!data.includes('\n\n')) {
        const chunk = await iterator.next();
        assert(!chunk.done);
        data += String(chunk.value);
      }
      const messagePath = /^data: *(\S+)/m.exec(data)?.[1];
      assert.ok(messagePath?.startsWith('/mcp/message?sessionId='));
      const result = await proxy.client.request({
        method: 'POST',
        path: messagePath!,
        headersTimeout: 5000,
        headers: { 'content-type': 'application/json', 'mcp-proxy-type': 'ignored' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'sse-test', version: '1' } },
        }),
      });
      assert.equal(result.statusCode, 202);
      await result.body.dump();
    } finally {
      await destroy();
    }
  });

  it('forwards a stateful stream session across workers', async () => {
    const { endpoint, connectWorker, destroy } = createConnections();
    const headers = { accept: 'application/json, text/event-stream', 'content-type': 'application/json' };
    const post = (client: HttpClient, message: object, session?: string, extra = {}) =>
      client.request({
        method: 'POST',
        path: endpoint.pathname,
        headersTimeout: 3000,
        headers: { ...headers, ...(session && { 'mcp-session-id': session }), ...extra },
        body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      });
    try {
      const owner = await connectWorker();
      const proxy = await connectWorker(owner.worker);
      const events = await connectWorker(owner.worker);
      const init = await post(owner.client, {
        method: 'initialize',
        id: 1,
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'cluster-test', version: '1' },
        },
      });
      assert.equal(init.statusCode, 200);
      await init.body.dump();
      const session = init.headers['mcp-session-id'];
      assert(typeof session === 'string');
      // A live ID is bound to its original route on both workers.
      for (const { client } of [owner, proxy]) {
        const other: Dispatcher.ResponseData = await client.request({
          method: 'POST',
          path: '/mcp/other/stream',
          headers: { ...headers, 'mcp-session-id': session },
          body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
        });
        assert.equal(other.statusCode, 404);
        assert.deepEqual(await other.body.json(), {
          jsonrpc: '2.0',
          error: { code: -32001, message: 'Session not found' },
          id: null,
        });
      }
      const ack = await post(proxy.client, { method: 'notifications/initialized' }, session, {
        'mcp-proxy-registration-id': 'overridden-by-forwarder',
      });
      assert.equal(ack.statusCode, 202);
      assert.equal(ack.headers['content-type'], undefined);
      assert.equal(await ack.body.text(), '');

      const stream = await events.client.request({
        method: 'GET',
        path: endpoint.pathname,
        headersTimeout: 3000,
        headers: { accept: 'text/event-stream', 'mcp-session-id': session },
      });
      assert.equal(stream.statusCode, 200);

      assert.equal(stream.headers['mcp-session-id'], session);

      const list = await post(proxy.client, { id: 2, method: 'tools/list' }, session);
      assert.equal(list.statusCode, 200);

      assert.match(await list.body.text(), /inspect/);

      const closed = await proxy.client.request({
        method: 'DELETE',
        path: endpoint.pathname,
        headersTimeout: 3000,
        headers: { 'mcp-session-id': session, 'content-type': 'text/plain' },
      });
      assert.equal(closed.statusCode, 200);
      await closed.body.dump();
      await stream.body.dump();
    } finally {
      await destroy();
    }
  });
});
