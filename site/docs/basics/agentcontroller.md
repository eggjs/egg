# Agent Controller

## Choose a version

| Decorator                 | Route prefix | Use it when                                                                                                                                   |
| ------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `@AgentController()` (V1) | `/api/v1`    | Your executor already yields Claude Code SDK-shaped `AgentMessage` objects. Egg infers persistence and SSE event names from the message type. |
| `@AgentControllerV2()`    | `/api/v2`    | Your executor chooses the event name, payload and persistence for each `RuntimeMessage`. This works with any provider.                        |

Both versions expose thread, run, cancellation and streaming routes. To migrate gradually, register separate controller classes and use a different storage prefix for each version.

## Run a V2 controller

In an Egg app with Tegg controllers enabled, install `@eggjs/tegg` and `@eggjs/agent-runtime`. This example counts input messages without calling a model. The in-memory storage client is local to one worker and loses its data on restart. Use a shared, persistent store in production.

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

With Egg's [default CSRF protection](../core/security.md), first send a `GET` to `/`. Keep the cookies and copy the `csrfToken` cookie value into the `x-csrf-token` header on both POST routes. Send a JSON `POST` to `/api/v2/runs/wait` with this body.

```json
{ "input": { "messages": [{ "role": "user", "content": "hello" }] } }
```

Use the returned `threadId` in `GET /api/v2/threads/<threadId>` to see the input and the reply. For SSE, send the same body to `/api/v2/runs/stream`. Set `persistence` to `'transient'` for progress events that should stay out of history. For an executor that supports resumption, set `sessionCommitted: true` once the provider can resume the session.

## Cancel a run

Send `POST /api/v2/runs/<id>/cancel` (use `/api/v1` for V1). Check the returned `status` before assuming the run was cancelled. The default runtime serializes status updates for each run within one instance. Workers sharing a store do not share this lock.

- If the run is already in a terminal state when the runtime first reads it, the request returns HTTP 409. Use `GET /api/v2/runs/<id>` to check the result.
- If the run finishes between that read and the attempt to write `cancelling`, the response preserves the final status, such as `completed` or `failed`.
- If the executor takes too long to commit its session (`cancelCommitTimeoutMs`, default 30 seconds), the request returns HTTP 408 and the run moves from `cancelling` to `failed`.
- After signalling an abort, the runtime waits for the executor to stop (`abortTimeoutMs`, default 10 seconds). This includes executor cleanup and excludes store calls. If this wait expires, the request also returns HTTP 408 and the runtime marks the run as `failed`. The executor may still be running. Starting another run on the same thread can cause the two to overlap.

Both timeouts are options on `AgentRuntime`.

## Upgrade a custom AgentStore

If a write succeeds but its acknowledgement is lost, the runtime reads the transcript before retrying. A missing ID or stale read can duplicate a message. Update custom stores for **both versions** before enabling the new runtime.

1. In `appendMessages()`, preserve `eggExt` including each `eggExt.runtimeMessageId`. Existing records without IDs need no backfill.
2. For `getThread(threadId, { includeAllMessages: true })`, read every committed record immediately, including non-conversation messages. Bypass stale caches and lagging replicas for this read.
3. Upgrade all readers before writing V2 records. For default reads and `hasMessages()`, use `isConversationMessage` from `@eggjs/tegg/agent` so both respect the V2 `conversational` flag.

Test your adapter by committing a batch, throwing before returning the acknowledgement and checking that a retry leaves one copy of each record.
