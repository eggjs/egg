# MCP 控制器

## 注册工具

在已启用 Tegg 控制器的应用中安装 `@eggjs/mcp-proxy-plugin`、`@eggjs/tegg` 和 `zod`。在已有的插件配置中启用 MCP 代理。

```ts
// config/plugin.ts
export default {
  mcpProxy: { enable: true, package: '@eggjs/mcp-proxy-plugin' },
};
```

### Tool

`@MCPController` 的 `name` 指定 MCP 服务。下面的示例在 `HelloMCP` 上注册 `greet` 工具。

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

### Prompt

```typescript
import { MCPController, type PromptArgs, type MCPPromptResponse, MCPPrompt, PromptArgsSchema } from '@eggjs/tegg';
import z from 'zod';

export const PromptType = {
  name: z.string(),
};

// interface MCPPromptParams {
//     name?: string;
//     description?: string;
// }

@MCPController({
  name: 'HelloMCP',
})
export class MCPFooController {
  @MCPPrompt()
  // 请在这里用 typeof
  async foo(@PromptArgsSchema(PromptType) args: PromptArgs<typeof PromptType>): Promise<MCPPromptResponse> {
    return {
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Generate a concise but descriptive commit message for these changes:\n\n${args.name}`,
          },
        },
      ],
    };
  }
}
```

### Resource

```typescript
import { MCPController, type MCPResourceResponse, MCPResource } from '@eggjs/tegg';

// export interface MCPResourceUriParams {
//     name?: string;
//     uri: string;
//     metadata?: ResourceMetadata;
// }
// export interface MCPResourceTemplateParams {
//     name?: string;
//     template: ConstructorParameters<typeof ResourceTemplate>;
//     metadata?: ResourceMetadata;
// }
// export type MCPResourceParams = MCPResourceUriParams | MCPResourceTemplateParams;

@MCPController({
  name: 'HelloMCP',
})
export class MCPFooController {
  @MCPResource({
    template: [
      'hitu://npm/{name}/{?version}',
      {
        list: undefined,
      },
    ],
  })
  async car(uri: URL): Promise<MCPResourceResponse> {
    return {
      contents: [
        {
          uri: uri.toString(),
          text: `MOCK TEXT`,
        },
      ],
    };
  }
}
```

### Notification

```typescript
import {
  MCPController,
  type ToolArgs,
  type MCPToolResponse,
  MCPTool,
  type ToolExtra,
  ToolArgsSchema,
  Extra,
} from '@eggjs/tegg';
import z from 'zod';

export const NotificationType = {
  interval: z.number().describe('Interval in milliseconds between notifications').default(100),
  count: z.number().describe('Number of notifications to send (0 for 100)').default(50),
};

@MCPController()
export class AppController {
  @MCPTool({
    name: 'start-notification-stream',
    description: 'Starts sending periodic notifications for testing resumability',
  })
  async startNotificationStream(
    @ToolArgsSchema(NotificationType) args: ToolArgs<typeof NotificationType>,
    @Extra() extra: ToolExtra,
  ): Promise<MCPToolResponse> {
    const { interval, count } = args;
    const { sendNotification } = extra;
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    let counter = 0;

    while (count === 0 || counter < count) {
      counter++;
      try {
        await sendNotification({
          method: 'notifications/message',
          params: {
            level: 'info',
            data: `Periodic notification #${counter}`,
          },
        });
      } catch (error) {
        console.error('Error sending notification:', error);
      }
      await sleep(interval);
    }

    return {
      content: [
        {
          type: 'text',
          text: `Started sending periodic notifications every ${interval}ms`,
        },
      ],
    };
  }
}
```

#### 调用

```ts
import { HTTPBody, HTTPController, HTTPMethod, HTTPMethodEnum, Inject } from 'egg';
import { MCPClientFactory } from 'egg/mcp';

export interface ListMcpRequest {
  appname: string;
  category?: string;
  servername: string;
  clientName?: string;
  uniqueId?: string;
  version?: string;
}

export interface CallMcpRequest {
  appname: string;
  category?: string;
  servername: string;
  clientName?: string;
  uniqueId?: string;
  version?: string;
  toolName: string;
  arguments: Record<string, object>;
}

@HTTPController({ path: '/api/mcp/admin/demo' })
export default class MCPDemoHTTPController {
  @Inject()
  private readonly mcpClientFactory: MCPClientFactory;

  @HTTPMethod({
    method: HTTPMethodEnum.POST,
    path: '/list',
  })
  async getMcpTools(@HTTPBody() request: ListMcpRequest): Promise<Record<string, string>> {
    const client = await this.mcpClientFactory.build(
      {
        name: request.clientName ?? request.servername,
        version: request.version ?? '1.0.0',
      },
      {
        serverSubConfig: {
          appname: request.appname,
          uniqueId: request.uniqueId,
          serverName: request.servername,
          category: request.category,
        },
      },
    );
    const tools = await client.listTools();
    return tools as any;
  }

  @HTTPMethod({
    method: HTTPMethodEnum.POST,
    path: '/call',
  })
  async callMcpTools(@HTTPBody() request: CallMcpRequest): Promise<Record<string, string>> {
    const client = await this.mcpClientFactory.build(
      {
        name: request.clientName ?? request.servername,
        version: request.version ?? '1.0.0',
      },
      {
        serverSubConfig: {
          appname: request.appname,
          uniqueId: request.uniqueId,
          serverName: request.servername,
          category: request.category,
        },
      },
    );
    const res = await client.callTool({
      name: request.toolName,
      arguments: request.arguments ?? {},
    });
    return res as any;
  }
}
```

## 单元测试

按照[单元测试指南](./unittest.md)配置 `@eggjs/mock` 和 Vitest。从 `@eggjs/controller-plugin` 的测试入口导入 `mcpRequest`，应用实例上不会增加同名方法。第二个参数填写 `@MCPController` 的 `name`。如果使用默认服务，直接调用 `mcpRequest(app)`。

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

也可以用 `.sse()` 或 `.stateless()` 测试其他传输方式。调用 `.connect()` 后，请在 `finally` 中关闭客户端。如果只发一次请求，`await mcpRequest(app, 'HelloMCP').listTools()` 会自动创建和关闭客户端。
