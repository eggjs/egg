import path from 'node:path';

import { mm, type MockApplication } from '@eggjs/mock';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { describe, it, afterAll, beforeAll, expect } from 'vite-plus/test';

import { MCPProxyHook } from '../src/index.ts';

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

  for (const protocol of ['streamable', 'stateless', 'sse'] as const) {
    it('injects context and advertises output schema and UI metadata over ' + protocol, async () => {
      const client = await app.mcpRequest()[protocol]().set('x-test', 'echo').connect();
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
