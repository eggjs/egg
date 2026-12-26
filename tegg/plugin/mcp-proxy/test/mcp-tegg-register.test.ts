import assert from 'node:assert';
import path from 'node:path';

import { mcpRequest } from '@eggjs/controller-plugin/test/mcp';
import { mm, type MockApplication } from '@eggjs/mock';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { describe, it, afterAll, beforeAll, expect, vi } from 'vite-plus/test';

import { MCPProxyHook } from '../src/index.ts';
import { MCPProxyDataClient } from '../src/lib/MCPProxyDataClient.ts';

// End-to-end coverage for Egg MCP controller registration and route mounting.
describe('plugin/mcp-proxy/test/mcp-tegg-register.test.ts', () => {
  let app: MockApplication;

  beforeAll(async () => {
    app = mm.app({
      baseDir: path.join(__dirname, 'fixtures/apps/mcp-tegg-controller'),
    });
    await app.ready();
  }, 30_000);

  afterAll(async () => {
    await app.close();
  });

  it('mounts app.mcpRouter through the controller boot', () => {
    expect((app as any).mcpRouter).toBeTruthy();
    expect((app as any).mcpRouter.constructor.name).toBe('EggMcpRouter');
    expect((app as any).mcpRouter.hooks).toContain(MCPProxyHook);
    expect((app as any).config.mcp.hooks).toBe((app as any).mcpRouter.hooks);
  });

  it('registers the MCP routes (registerServer ran)', async () => {
    const res = await app.httpRequest().get('/mcp/stateless/stream');
    expect(res.status).toBe(405);
  });

  it('rejects missing or unknown proxy types with a JSON-RPC error', async () => {
    const url = `http://127.0.0.1:${app.config.mcp.proxyPort}/`;
    for (const type of [undefined, 'unknown', 'toString']) {
      const response = await fetch(url, { headers: type ? { 'mcp-proxy-type': type } : {} });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        jsonrpc: '2.0',
        error: { code: -32600, message: 'Invalid proxy type' },
        id: null,
      });
    }
  });

  it('keeps the current worker registered after an old session unregisters', async () => {
    const registry = new MCPProxyDataClient({ logger: app.logger });
    const current = { pid: 1, port: 1000, registrationId: 'current' };
    await registry.registerClient('reused', { ...current, registrationId: 'previous' });
    await registry.registerClient('reused', current);
    await registry.unregisterClient('reused', 'previous');
    expect(await registry.getClient('reused')).toEqual(current);
    await registry.unregisterClient('reused', 'current');
    expect(await registry.getClient('reused')).toBeUndefined();
  });

  it('rejects a forwarded request for an earlier registration of the same session ID', async () => {
    const client = await mcpRequest(app).streamable().connect();
    try {
      assert('sessionId' in client.transport);
      const sessionId = client.transport.sessionId;
      assert(sessionId);
      const response = await fetch(`http://127.0.0.1:${app.config.mcp.proxyPort}/`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'mcp-session-id': sessionId,
          'mcp-proxy-type': 'MCP_STREAM_PROXY',
          'mcp-proxy-registration-id': 'previous',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/list' }),
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: -32001 } });
      expect((await client.listTools()).tools.some((tool: Tool) => tool.name === 'inspect')).toBe(true);
    } finally {
      await client.close();
    }
  });

  it('selects a named server without extending the application', async () => {
    const { tools } = await mcpRequest(app, 'other').listTools();
    expect(tools.map((tool) => tool.name)).toEqual(['identify']);
    expect(app).not.toHaveProperty('mcpRequest');
  });

  it('closes the local client even if session termination fails', async () => {
    const client = await mcpRequest(app).streamable().connect();
    assert('terminateSession' in client.transport);
    const close = vi.spyOn(client.client, 'close');
    const terminate = client.transport.terminateSession.bind(client.transport);
    vi.spyOn(client.transport, 'terminateSession').mockImplementationOnce(async () => {
      await terminate();
      throw new Error('termination failed');
    });
    try {
      await expect(client.close()).rejects.toThrow('termination failed');
      expect(close).toHaveBeenCalledOnce();
    } finally {
      if (!close.mock.calls.length) await client.client.close();
    }
  });

  for (const protocol of ['streamable', 'stateless', 'sse'] as const) {
    it('injects context and advertises output schema and UI metadata over ' + protocol, async () => {
      const client = await mcpRequest(app)
        [protocol]({ requestInit: { headers: { 'X-Test': 'initial' } } })
        .set('x-test', 'old')
        .set('X-TEST', 'echo')
        .connect();
      try {
        const { tools } = await client.listTools();
        const tool = tools.find((item: Tool) => item.name === 'inspect');
        expect(tool?._meta?.ui).toEqual({ resourceUri: 'ui://test/tool', visibility: ['model', 'app'] });
        expect(tool?.outputSchema?.properties?.value).toMatchObject({ type: 'string' });
        const result = await client.callTool({ name: 'inspect', arguments: {} });
        expect(result.structuredContent).toEqual({ value: 'echo' });
      } finally {
        await client.close();
      }
    });
  }
});
