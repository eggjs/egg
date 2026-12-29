# Agent 控制器

## 选择版本

| 装饰器                     | 路由前缀  | 适用场景                                                                                                 |
| -------------------------- | --------- | -------------------------------------------------------------------------------------------------------- |
| `@AgentController()`（V1） | `/api/v1` | 执行器已经按 Claude Code SDK 的格式产出 `AgentMessage`，由 Egg 根据消息类型推断是否持久化和 SSE 事件名。 |
| `@AgentControllerV2()`     | `/api/v2` | 执行器通过 `RuntimeMessage` 逐条指定事件名、内容和持久化方式，可对接任意模型提供方。                     |

两个版本都提供会话、运行、取消和流式响应接口。渐进迁移时，可以分别注册两个控制器类，并为两个版本使用不同的存储前缀。

## 运行 V2 控制器

在已经启用 Tegg 控制器的 Egg 应用中安装 `@eggjs/tegg` 和 `@eggjs/agent-runtime`。下面的示例统计输入消息数，无需调用模型。示例中的内存存储只在当前进程内有效，重启后数据会丢失。生产环境请使用可跨进程共享的持久化存储。

```ts
// app/controller/agent.ts
import { OSSAgentStore } from '@eggjs/agent-runtime';
import {
  AgentControllerV2,
  RUNTIME_MESSAGE_PROTOCOL,
  type AgentHandlerV2,
  type AgentStore,
  type CreateRunInput,
  type RuntimeMessage,
} from '@eggjs/tegg/agent';

@AgentControllerV2()
export class DemoAgentController implements AgentHandlerV2 {
  async createStore(): Promise<AgentStore> {
    const objects = new Map<string, string>();
    return new OSSAgentStore({
      prefix: 'demo/v2',
      client: {
        async get(key) {
          return objects.get(key) ?? null;
        },
        async put(key, value) {
          objects.set(key, value);
        },
      },
    });
  }

  async *execRun(input: CreateRunInput, signal?: AbortSignal): AsyncGenerator<RuntimeMessage> {
    signal?.throwIfAborted();
    yield {
      protocol: RUNTIME_MESSAGE_PROTOCOL,
      eventType: 'message',
      persistence: 'durable',
      payload: { role: 'assistant', text: 'Messages received: ' + input.input.messages.length },
    };
  }
}
```

使用 Egg [默认的 CSRF 防护](../core/security.md)时，先请求 `GET /`。保留返回的 Cookie，并在下文两个 POST 请求的 `x-csrf-token` 请求头中填入 `csrfToken` 的值。向 `/api/v2/runs/wait` 发送以下 JSON 请求体。

```json
{ "input": { "messages": [{ "role": "user", "content": "hello" }] } }
```

用返回的 `threadId` 请求 `GET /api/v2/threads/<threadId>`，即可看到输入和回复。把同样的请求体发到 `/api/v2/runs/stream` 可以接收 SSE 事件。只需推送、不写入历史的进度事件可设置 `persistence: 'transient'`。如果执行器支持恢复会话，请在模型提供方已经可以恢复会话时设置 `sessionCommitted: true`。

## 取消运行

发送 `POST /api/v2/runs/<id>/cancel`（V1 使用 `/api/v1` 前缀）。请根据响应中的 `status` 判断运行是否已取消。默认运行时在同一实例内串行更新同一个运行的状态。多个 Worker 即使共用存储，也不共享这把锁。

- 如果运行时首次读取时运行已处于终态，请求会返回 HTTP 409。可通过 `GET /api/v2/runs/<id>` 查询结果。
- 如果运行在首次读取后、尝试写入 `cancelling` 前结束，响应会保留实际终态，例如 `completed` 或 `failed`。
- 如果等待执行器提交会话超时（`cancelCommitTimeoutMs`，默认 30 秒），请求会返回 HTTP 408，运行状态从 `cancelling` 变为 `failed`。
- 发出中止信号后，运行时会等待执行器停止（`abortTimeoutMs`，默认 10 秒）。等待时间包括执行器清理资源的时间，不计入存储调用耗时。如果等待超时，请求也会返回 HTTP 408，运行时会将运行标记为 `failed`。此时执行器可能仍在运行，在同一会话中发起新运行可能导致两次执行重叠。

这两个超时选项都在创建 `AgentRuntime` 实例时设置。

## 迁移自定义 AgentStore

如果写入成功但调用方没收到确认，运行时会先查历史记录再重试。丢失消息 ID 或读到旧数据都可能造成重复写入。**V1 和 V2** 的自定义存储都需要在升级运行时前完成以下调整。

1. `appendMessages()` 原样保留 `eggExt`，包括每条消息的 `eggExt.runtimeMessageId`。历史记录缺少 ID 时无需回填。
2. `getThread(threadId, { includeAllMessages: true })` 必须立即返回所有已提交记录，包括不在对话中展示的消息。这次读取应避开过期缓存和有复制延迟的从库。
3. 写入 V2 记录前先升级所有读取方。默认读取和 `hasMessages()` 都用 `@eggjs/tegg/agent` 导出的 `isConversationMessage` 判断消息是否属于对话，确保两者遵循 V2 的 `conversational` 标记。

验证迁移时，可以在写入一批消息后、返回确认前模拟抛错，再检查重试后每条记录是否都只保存了一次。
