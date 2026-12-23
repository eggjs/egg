# MCP Controller

## Register a tool

In an app with Tegg controllers enabled, install `@eggjs/mcp-proxy-plugin`, `@eggjs/tegg` and `zod`. Add the MCP proxy to your existing plugin configuration.

```ts
// config/plugin.ts
export default {
  mcpProxy: { enable: true, package: '@eggjs/mcp-proxy-plugin' },
};
```

The `name` option on `@MCPController` selects the MCP server. This example registers the `greet` tool on `HelloMCP`.

```ts
// app/controller/hello.ts
import { MCPController, MCPTool, ToolArgsSchema } from '@eggjs/tegg';
import { z } from 'zod';

const args = { name: z.string() };

@MCPController({ name: 'HelloMCP' })
export class HelloController {
  @MCPTool()
  async greet(@ToolArgsSchema(args) input: { name: string }) {
    return { content: [{ type: 'text' as const, text: 'Hello, ' + input.name }] };
  }
}
```

## Test the tool

Use Egg's [test setup](./unittest.md) with `@eggjs/mock` and Vitest. Import `mcpRequest` from the test entry in `@eggjs/controller-plugin`. Only tests that import this entry load the MCP test client. Pass the name from `@MCPController` or use `mcpRequest(app)` for the default server.

```ts
// test/hello.test.ts
import assert from 'node:assert/strict';
import { mcpRequest } from '@eggjs/controller-plugin/test/mcp';
import { app } from '@eggjs/mock/bootstrap';
import { it } from 'vitest';

it('calls the greeting tool', async () => {
  const client = await mcpRequest(app, 'HelloMCP').streamable().connect();
  try {
    const result = await client.callTool('greet', { name: 'Egg' });
    assert.deepEqual(result.content, [{ type: 'text', text: 'Hello, Egg' }]);
  } finally {
    await client.close();
  }
});
```

Use `.sse()` or `.stateless()` to test other transports. With `.connect()`, always close the client in `finally`. For a single request, `await mcpRequest(app, 'HelloMCP').listTools()` opens and closes the client for you.
