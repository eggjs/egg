import { EventEmitter } from 'node:events';
import { appendFileSync, createReadStream, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import type {
  CreateRunInput,
  CreateThreadOptions,
  GetThreadOptions,
  ThreadObject,
  ThreadObjectWithMessages,
  RunObject,
  RunRecord,
  AgentMessage,
  AgentStore,
  RunUsage,
  RuntimeMessage,
  StreamEvent,
} from '@eggjs/tegg-types/agent-runtime';
import {
  hasRuntimeMessageProtocol,
  runtimeMessageViolation,
  RUNTIME_MESSAGE_CONVERSATIONAL_KEY,
  RUNTIME_MESSAGE_PROTOCOL_KEY,
  RUNTIME_MESSAGE_PROTOCOL,
  RunStatus,
  AgentObjectType,
  AgentConflictError,
  AgentInvalidRequestError,
  AgentNotFoundError,
  AgentTimeoutError,
} from '@eggjs/tegg-types/agent-runtime';
import type { EggLogger } from 'egg-logger';

import { MessageConverter } from './MessageConverter.ts';
import { RunBuilder } from './RunBuilder.ts';
import type { SSEWriter } from './SSEWriter.ts';

const HEARTBEAT_INTERVAL_MS = 10_000;
const EVENT_DIR = join(tmpdir(), 'agent-runtime-events');
const DEFAULT_CANCEL_COMMIT_TIMEOUT_MS = 30_000;
const DEFAULT_ABORT_TIMEOUT_MS = 10_000;
// Node runs a timer with a longer delay, or with Infinity, after about 1ms.
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

function validateMetadata(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new AgentInvalidRequestError("'metadata' must be an object");
  }
  return value as Record<string, unknown>;
}

interface RunEventBuffer {
  filePath: string;
  lastSeq: number;
  done: boolean;
  emitter: EventEmitter;
}

export const AGENT_RUNTIME: unique symbol = Symbol('agentRuntime');

/**
 * The executor interface — execRun is required so the runtime can delegate
 * execution back through the controller's prototype chain (AOP/mock friendly).
 *
 * `isSessionCommitted` is an optional hook that lets the executor tell the
 * runtime when its underlying session has been persisted to storage (e.g. the
 * Claude Code SDK jsonl file). The runtime uses this to decide when a pending
 * `cancelRun` can safely abort and persist the thread. See AgentHandler.ts
 * for the semantics and the default heuristic used when this hook is absent.
 */
export interface AgentExecutor {
  execRun(input: CreateRunInput, signal?: AbortSignal): AsyncGenerator<AgentMessage | RuntimeMessage>;
  isSessionCommitted?(msg: AgentMessage, history: AgentMessage[]): boolean | Promise<boolean>;
}

/**
 * What the runtime actually needs to know about a message, once the
 * version-specific details are stripped away.
 *
 * Both contracts converge here, so everything downstream — the run state machine,
 * the SSE event log and its `lastSeq` replay, the cancel watchdog, the persistence
 * cursor — is written once and shared:
 *
 *   V1 (`@AgentController`)   Claude-shaped `AgentMessage` → inferred via heuristics
 *   V2 (`@AgentControllerV2`) self-describing `RuntimeMessage` → read off its fields
 */
interface NormalizedMessage {
  /** Which contract produced this message; decides the fallbacks that apply. */
  readonly protocol: 'v1' | 'v2';
  /** The value handed to the store and to SSE consumers. */
  readonly message: AgentMessage;
  readonly eventType: string;
  readonly durable: boolean;
  readonly conversational: boolean;
  /**
   * V1 leaves this undefined so the hook/heuristic decides. V2 states it, and a
   * missing value means "not committed" — the runtime cannot inspect an opaque
   * payload, so there is nothing to fall back to.
   */
  readonly sessionCommitted?: boolean;
  readonly usage?: RunUsage;
  readonly apiDurationMs?: number;
}

export interface AgentRuntimeOptions {
  executor: AgentExecutor;
  store: AgentStore;
  logger: EggLogger;
  /**
   * How long cancelRun should wait for the executor's session to become
   * committed before giving up and marking the run as failed. Defaults to
   * 30 seconds.
   */
  cancelCommitTimeoutMs?: number;
  /**
   * How long a run waits for its executor to stop after the abort signal fires
   * (cancelRun, the caller's signal or destroy()), cleanup included. Store calls
   * do not count. When it expires, the runtime stops reading the executor and
   * stores the run as failed. The executor may still be running at that point.
   * Must be between 0 and 2147483647. Defaults to 10 seconds.
   */
  abortTimeoutMs?: number;
}

interface RunTaskState {
  promise: Promise<void>;
  abortController: AbortController;
  /** True once the executor has reported (or the heuristic has detected) that
   *  its session is safely persisted and the run can be cancelled cleanly. */
  committed: boolean;
  /** Emits 'commit' the first time committed flips to true, and 'end' when the
   *  task's execution finally finishes (success, failure, or abort). */
  emitter: EventEmitter;
  /** Set when the executor did not stop within `abortTimeoutMs` after the abort
   *  and the runtime stopped waiting for it. */
  abortTimeoutError?: AgentTimeoutError;
  /** What is left of `abortTimeoutMs` after the waits so far. Unset until the
   *  first wait after the abort settles. */
  abortBudgetMs?: number;
  /** True when the store rejected the `failed` status of an abort timeout. The
   *  task then stays registered, see releaseTask. */
  abortTimeoutUnstored?: boolean;
}

export class AgentRuntime {
  private static readonly TERMINAL_RUN_STATUSES = new Set<RunStatus>([
    RunStatus.Completed,
    RunStatus.Failed,
    RunStatus.Cancelled,
    RunStatus.Expired,
  ]);

  private store: AgentStore;
  private runningTasks: Map<string, RunTaskState>;
  private runBuffers: Map<string, RunEventBuffer>;
  private runStatusWriteTails: Map<string, Promise<void>>;
  private executor: AgentExecutor;
  private logger: EggLogger;
  private cancelCommitTimeoutMs: number;
  private abortTimeoutMs: number;

  constructor(options: AgentRuntimeOptions) {
    this.executor = options.executor;
    this.store = options.store;
    if (!options.logger) {
      throw new Error('AgentRuntimeOptions.logger is required');
    }
    this.logger = options.logger;
    this.cancelCommitTimeoutMs = options.cancelCommitTimeoutMs ?? DEFAULT_CANCEL_COMMIT_TIMEOUT_MS;
    this.abortTimeoutMs = options.abortTimeoutMs ?? DEFAULT_ABORT_TIMEOUT_MS;
    // Negated so NaN fails too.
    if (!(this.abortTimeoutMs >= 0 && this.abortTimeoutMs <= MAX_TIMER_DELAY_MS)) {
      throw new RangeError(
        `AgentRuntimeOptions.abortTimeoutMs must be between 0 and ${MAX_TIMER_DELAY_MS}, got ${this.abortTimeoutMs}`,
      );
    }
    this.runningTasks = new Map();
    this.runBuffers = new Map();
    this.runStatusWriteTails = new Map();
  }

  async createThread(options?: CreateThreadOptions): Promise<ThreadObject> {
    const thread = await this.store.createThread(options?.metadata);
    return {
      id: thread.id,
      object: AgentObjectType.Thread,
      createdAt: thread.createdAt,
      metadata: thread.metadata ?? {},
    };
  }

  async getThread(threadId: string, options?: GetThreadOptions): Promise<ThreadObjectWithMessages> {
    const thread = await this.store.getThread(threadId, options);
    return {
      id: thread.id,
      object: AgentObjectType.Thread,
      createdAt: thread.createdAt,
      metadata: thread.metadata ?? {},
      messages: thread.messages,
    };
  }

  /**
   * Resolve the thread for a run and persist the run's `metadata` onto the
   * thread. The same `metadata` is also stored on the run record (see
   * {@link AgentStore.createRun}); here it initializes an auto-created thread or
   * is shallow-merged into an existing thread's `meta.json`.
   */
  private async ensureThread(input: CreateRunInput): Promise<{ threadId: string; input: CreateRunInput }> {
    const metadata = validateMetadata(input.metadata);
    if (input.threadId) {
      const isResume = this.store.hasMessages
        ? await this.store.hasMessages(input.threadId)
        : (await this.store.getThread(input.threadId)).messages.length > 0;
      if (metadata && Object.keys(metadata).length > 0) {
        if (!this.store.updateThreadMetadata) {
          throw new Error('AgentStore does not support updating thread metadata');
        }
        // Best-effort: the same metadata is already persisted on the run record,
        // so a failure to mirror it onto the thread must not fail run creation.
        try {
          await this.store.updateThreadMetadata(input.threadId, metadata);
        } catch (err) {
          this.logger.error('[AgentRuntime] failed to persist metadata onto thread threadId=%s:', input.threadId, err);
        }
      }
      return { threadId: input.threadId, input: { ...input, isResume } };
    }
    const thread = await this.store.createThread(metadata);
    return { threadId: thread.id, input: { ...input, threadId: thread.id, isResume: false } };
  }

  async syncRun(input: CreateRunInput, signal?: AbortSignal): Promise<RunObject> {
    const { threadId, input: resolvedInput } = await this.ensureThread(input);
    input = resolvedInput;

    const run = await this.store.createRun(input.input.messages, threadId, input.config, input.metadata);
    const rb = RunBuilder.create(run, threadId);

    // Bridge external signal to an internal AbortController so cancelRun can abort syncRun
    const abortController = new AbortController();
    if (signal) {
      if (signal.aborted) {
        abortController.abort();
      } else {
        signal.addEventListener('abort', () => abortController.abort(), { once: true });
      }
    }

    // Register in runningTasks so cancelRun can find and await this run.
    let resolveTask!: () => void;
    const taskPromise = new Promise<void>((r) => {
      resolveTask = r;
    });
    const task: RunTaskState = {
      promise: taskPromise,
      abortController,
      committed: false,
      emitter: new EventEmitter(),
    };
    this.runningTasks.set(run.id, task);

    const streamMessages: AgentMessage[] = [];
    // Normalization results in yield order, parallel to `streamMessages`.
    // Deliberately not keyed by the message object: a V2 payload may be any
    // object, including one yielded more than once, so identity is not a usable
    // key — and a primitive would not be a valid WeakMap key at all.
    const normalized: NormalizedMessage[] = [];
    // Mirror the turn's transcript into thread storage. Guarded by
    // task.committed so we never write a thread the executor has not persisted
    // to its own session; idempotent so the success path and any catch-block
    // persist never duplicate history. The in-loop flush makes a running turn
    // visible to OSS-polling readers incrementally.
    const { flush, flushQuietly } = this.createMessageFlusher(threadId, run.id, input, task, normalized);
    try {
      const notStarted = await this.startRun(run.id, rb);
      if (notStarted) {
        return RunBuilder.create(notStarted, threadId).snapshot();
      }

      for await (const msg of this.readExecutor(input, task)) {
        // The check after the loop finalises the run.
        if (abortController.signal.aborted) break;
        const n = this.normalize(msg);
        streamMessages.push(n.message);
        normalized.push(n);
        await this.markCommittedIfNeeded(task, n, streamMessages);
        // Mirror each message as it is produced (gated on commit inside flush)
        // so an OSS-polling observer sees a running turn grow in real time.
        await flushQuietly();
      }

      // A late abort (external signal / destroy) can land while the last
      // in-loop flush or markCommitted is awaiting; if the executor then ends
      // naturally we exit the loop without re-checking at the top. Re-check the
      // local signal before the success path so an aborted run is not marked
      // Completed (the store-status check below only catches cancelRun, which
      // writes a terminal-ish status).
      if (abortController.signal.aborted) {
        await flushQuietly();
        await this.finaliseAbortedRun(run.id, task);
        const latest = await this.store.getRun(run.id);
        return RunBuilder.fromRecord(latest).snapshot();
      }

      const notCompleted = await this.completeRun(run.id, rb, abortController.signal, normalized, flush);
      if (notCompleted) {
        await flushQuietly();
        await this.finaliseAbortedRun(run.id, task);
        const latest = await this.store.getRun(run.id);
        return RunBuilder.fromRecord(latest).snapshot();
      }

      return rb.snapshot();
    } catch (err: unknown) {
      if (abortController.signal.aborted) {
        await flushQuietly();
        await this.finaliseAbortedRun(run.id, task);
        const latest = await this.store.getRun(run.id);
        return RunBuilder.fromRecord(latest).snapshot();
      }
      // Non-abort failure (e.g. upstream stream terminated mid-turn). Persist
      // the partial transcript so the thread history keeps the user turn and
      // any committed assistant output instead of silently dropping the run.
      // No-op if the success path already appended (avoids duplicate history).
      await flushQuietly();
      try {
        await this.failRun(run.id, err as Error);
      } catch (storeErr) {
        this.logger.error('[AgentRuntime] failed to update run status after syncRun error:', storeErr);
      }
      throw err;
    } finally {
      task.emitter.emit('end');
      resolveTask();
      this.releaseTask(run.id, task);
    }
  }

  async asyncRun(input: CreateRunInput): Promise<RunObject> {
    const { threadId, input: resolvedInput } = await this.ensureThread(input);
    input = resolvedInput;

    const run = await this.store.createRun(input.input.messages, threadId, input.config, input.metadata);
    const rb = RunBuilder.create(run, threadId);

    const abortController = new AbortController();

    // Capture queued snapshot before background task mutates state
    const queuedSnapshot = rb.snapshot();

    // Register in runningTasks before the IIFE starts executing to avoid a race
    let resolveTask!: () => void;
    const taskPromise = new Promise<void>((r) => {
      resolveTask = r;
    });
    const task: RunTaskState = {
      promise: taskPromise,
      abortController,
      committed: false,
      emitter: new EventEmitter(),
    };
    this.runningTasks.set(run.id, task);

    void (async () => {
      const streamMessages: AgentMessage[] = [];
      // Normalization results in yield order, parallel to `streamMessages` (see syncRun).
      const normalized: NormalizedMessage[] = [];
      // Mirror the turn's transcript into thread storage (see syncRun /
      // createMessageFlusher for the commit-gate + idempotency semantics).
      const { flush, flushQuietly } = this.createMessageFlusher(threadId, run.id, input, task, normalized);
      try {
        if (await this.startRun(run.id, rb)) return;

        for await (const msg of this.readExecutor(input, task)) {
          if (abortController.signal.aborted) break;
          const n = this.normalize(msg);
          streamMessages.push(n.message);
          normalized.push(n);
          await this.markCommittedIfNeeded(task, n, streamMessages);
          // Mirror each message as it is produced (see syncRun).
          await flushQuietly();
        }

        // Late-abort re-check (see syncRun): close the window where an external
        // abort / destroy lands during the final loop body and the executor
        // then ends naturally, before the success path marks it Completed.
        if (abortController.signal.aborted) {
          await flushQuietly();
          await this.finaliseAbortedRun(run.id, task);
          return;
        }

        const notCompleted = await this.completeRun(run.id, rb, abortController.signal, normalized, flush);
        if (notCompleted) {
          await flushQuietly();
          await this.finaliseAbortedRun(run.id, task);
        }
      } catch (err: unknown) {
        if (!abortController.signal.aborted) {
          // Non-abort failure (e.g. upstream stream terminated mid-turn).
          // Persist the partial transcript before marking the run failed so
          // the thread history is not silently dropped. No-op if the success
          // path already appended (avoids duplicate history).
          await flushQuietly();
          try {
            await this.failRun(run.id, err as Error);
          } catch (storeErr) {
            this.logger.error('[AgentRuntime] failed to update run status after error:', storeErr);
          }
        } else {
          await flushQuietly();
          await this.finaliseAbortedRun(run.id, task);
          this.logger.error('[AgentRuntime] execRun error during abort:', err);
        }
      } finally {
        task.emitter.emit('end');
        resolveTask();
        this.releaseTask(run.id, task);
      }
    })();

    return queuedSnapshot;
  }

  /**
   * Start a streaming run with background execution.
   * The task continues running even if the SSE client disconnects.
   * Events are persisted to a JSONL file for reconnection support.
   */
  async streamRun(input: CreateRunInput, writer: SSEWriter): Promise<void> {
    const { threadId, input: resolvedInput } = await this.ensureThread(input);
    input = resolvedInput;

    const run = await this.store.createRun(input.input.messages, threadId, input.config, input.metadata);
    const rb = RunBuilder.create(run, threadId);

    // Create event buffer for this run (events persisted to JSONL file)
    if (!existsSync(EVENT_DIR)) {
      mkdirSync(EVENT_DIR, { recursive: true });
    }
    const buffer: RunEventBuffer = {
      filePath: join(EVENT_DIR, `${run.id}.jsonl`),
      lastSeq: 0,
      done: false,
      emitter: new EventEmitter(),
    };
    this.runBuffers.set(run.id, buffer);

    // Emit initial lifecycle event
    this.pushEvent(buffer, 'run_created', { runId: run.id, threadId });

    // Start background execution (not tied to SSE connection)
    const abortController = new AbortController();
    let resolveTask!: () => void;
    const taskPromise = new Promise<void>((r) => {
      resolveTask = r;
    });
    const task: RunTaskState = {
      promise: taskPromise,
      abortController,
      committed: false,
      emitter: new EventEmitter(),
    };
    this.runningTasks.set(run.id, task);

    void this.executeStreamBackground(input, run.id, threadId, rb, buffer, task).finally(() => {
      task.emitter.emit('end');
      resolveTask();
      this.releaseTask(run.id, task);
      this.runBuffers.delete(run.id);
      buffer.emitter.removeAllListeners();
    });

    // Stream events to the current client
    await this.streamEventsToWriter(buffer, writer, 0);
  }

  /**
   * Reconnect to a running or completed run's event stream.
   * Replays events after lastSeq, then continues real-time if still running.
   */
  async getRunStream(runId: string, writer: SSEWriter, lastSeq = 0): Promise<void> {
    const buffer = this.runBuffers.get(runId);
    if (buffer) {
      await this.streamEventsToWriter(buffer, writer, lastSeq);
      return;
    }

    // Task already finished — replay from JSONL file directly
    const filePath = join(EVENT_DIR, `${runId}.jsonl`);
    if (!existsSync(filePath)) {
      throw new AgentNotFoundError(`Run event stream not found: ${runId}`);
    }
    for await (const event of this.readEventsFromFile(filePath, lastSeq)) {
      if (writer.closed) return;
      writer.writeEvent(event.type, event);
    }
    if (!writer.closed) writer.end();
  }

  private pushEvent(buffer: RunEventBuffer, type: string, data: unknown): void {
    const event: StreamEvent = {
      seq: ++buffer.lastSeq,
      type,
      data,
      ts: Date.now(),
    };
    appendFileSync(buffer.filePath, JSON.stringify(event) + '\n');
    buffer.emitter.emit('event', event);
  }

  /**
   * Execute the run in the background, persisting events to JSONL file.
   * AgentMessage objects are passed through directly as event data.
   */
  private async executeStreamBackground(
    input: CreateRunInput,
    runId: string,
    threadId: string,
    rb: RunBuilder,
    buffer: RunEventBuffer,
    task: RunTaskState,
  ): Promise<void> {
    const abortController = task.abortController;
    const streamMessages: AgentMessage[] = [];
    // Normalization results in yield order, parallel to `streamMessages` (see syncRun).
    const normalized: NormalizedMessage[] = [];
    // Mirror the turn's transcript into thread storage (see syncRun /
    // createMessageFlusher). The SSE event log (pushEvent → JSONL) is separate
    // and always per-message; this flush controls the persisted thread mirror.
    const { flush, flushQuietly } = this.createMessageFlusher(threadId, runId, input, task, normalized);
    try {
      const notStarted = await this.startRun(runId, rb);
      if (notStarted) {
        this.pushEvent(buffer, 'error', { message: notStarted.status, runId });
        return;
      }

      for await (const msg of this.readExecutor(input, task)) {
        if (abortController.signal.aborted) break;

        const n = this.normalize(msg);
        streamMessages.push(n.message);
        normalized.push(n);

        // Event name and payload both come from the normalized view: V1 derives
        // them from the Claude-shaped message, V2 states them explicitly.
        this.pushEvent(buffer, n.eventType, n.message);

        await this.markCommittedIfNeeded(task, n, streamMessages);
        // Mirror each message to the thread as it is produced (see syncRun).
        // Separate from the SSE event log (pushEvent) above.
        await flushQuietly();
      }

      // Late-abort re-check (see syncRun): close the window where an external
      // abort / destroy lands during the final loop body and the executor then
      // ends naturally, before the success path marks it Completed.
      if (abortController.signal.aborted) {
        await flushQuietly();
        await this.finaliseAbortedRun(runId, task);
        this.pushEvent(buffer, 'error', { message: 'cancelled', runId });
        return;
      }

      const notCompleted = await this.completeRun(runId, rb, abortController.signal, normalized, flush);
      if (notCompleted) {
        await flushQuietly();
        await this.finaliseAbortedRun(runId, task);
        // Still in_progress means the abort stopped the completion.
        const message = notCompleted.status === RunStatus.InProgress ? 'cancelled' : notCompleted.status;
        this.pushEvent(buffer, 'error', { message, runId });
        return;
      }

      this.pushEvent(buffer, 'done', { result: 'success', runId });
    } catch (err: unknown) {
      if (!abortController.signal.aborted) {
        // Non-abort failure (e.g. upstream stream terminated mid-turn).
        // Persist the partial transcript before marking the run failed so the
        // thread history is not silently dropped. No-op if the success path
        // already appended (avoids duplicate history).
        await flushQuietly();
        try {
          await this.failRun(runId, err as Error);
        } catch (storeErr) {
          this.logger.error('[AgentRuntime] failed to update run status after error:', storeErr);
        }
        this.pushEvent(buffer, 'error', { message: (err as Error).message, runId });
      } else {
        await flushQuietly();
        await this.finaliseAbortedRun(runId, task);
        this.logger.error('[AgentRuntime] execRun error during abort:', err);
        this.pushEvent(buffer, 'error', { message: task.abortTimeoutError?.message ?? 'cancelled', runId });
      }
    } finally {
      buffer.done = true;
      buffer.emitter.emit('event');
    }
  }

  /**
   * Iterate the executor's messages without waiting forever for an executor
   * that ignores the abort signal. Once `abortTimeoutMs` expires this throws
   * AgentTimeoutError and never reads the executor again, so late output cannot
   * reach the thread or the run's status.
   */
  private async *readExecutor(
    input: CreateRunInput,
    task: RunTaskState,
  ): AsyncGenerator<AgentMessage | RuntimeMessage, void, undefined> {
    const iterator: AsyncIterator<AgentMessage | RuntimeMessage> = this.executor
      .execRun(input, task.abortController.signal)
      [Symbol.asyncIterator]();
    // True while the executor is paused at a yield, where return() can close it.
    let paused = false;
    try {
      while (true) {
        paused = false;
        const result = await this.waitForExecutor(task, iterator.next());
        if (result.done) return;
        paused = true;
        yield result.value;
      }
    } finally {
      const close = async (): Promise<unknown> => iterator.return?.();
      if (task.abortTimeoutError) {
        // Not awaited: an async generator handles return() only after its
        // pending next() settles. If it ever does, it stops at that yield.
        close().catch(() => {
          /* ignore */
        });
      } else if (paused) {
        await this.waitForExecutor(task, close());
      }
    }
  }

  /**
   * Settle with `pending`, a promise that depends on executor code. Before an
   * abort the wait has no limit. After it, all waits of the task share one
   * `abortTimeoutMs` budget, and the wait that uses it up rejects with
   * AgentTimeoutError. Time between waits, such as slow store calls, does not
   * count against the executor.
   */
  private waitForExecutor<T>(task: RunTaskState, pending: Promise<T>): Promise<T> {
    const { signal } = task.abortController;
    return new Promise<T>((resolve, reject) => {
      const budgetMs = task.abortBudgetMs ?? this.abortTimeoutMs;
      let startedAt: number | undefined;
      let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
      const startTimer = (): void => {
        startedAt = performance.now();
        timer = globalThis.setTimeout(() => {
          task.abortTimeoutError ??= new AgentTimeoutError(
            `Timed out waiting ${this.abortTimeoutMs}ms for executor to stop after the abort`,
          );
          reject(task.abortTimeoutError);
        }, budgetMs);
      };
      const cleanup = (): void => {
        clearTimeout(timer);
        signal.removeEventListener('abort', startTimer);
        if (startedAt !== undefined) {
          task.abortBudgetMs = Math.max(0, budgetMs - (performance.now() - startedAt));
        }
      };
      if (signal.aborted) {
        startTimer();
      } else {
        signal.addEventListener('abort', startTimer, { once: true });
      }
      pending.then(
        (value) => {
          cleanup();
          resolve(value);
        },
        (err: unknown) => {
          cleanup();
          reject(err);
        },
      );
    });
  }

  /**
   * Collapse either contract into {@link NormalizedMessage}.
   *
   * The V1 branch reproduces the runtime's original inline logic verbatim, so a
   * `@AgentController` app observes no behavioural change: `stream_event` (and the
   * `system/thinking_tokens` bookkeeping message) stay out of thread history,
   * `msg.type` doubles as the SSE event name, and usage keeps coming from
   * Claude-shaped `result` messages via {@link MessageConverter.extractUsage}.
   *
   * The V2 branch simply reads the fields the executor declared, and exposes
   * `payload` as the stored/streamed value — the framework never inspects it.
   */
  private normalize(msg: AgentMessage | RuntimeMessage): NormalizedMessage {
    if (hasRuntimeMessageProtocol(msg)) {
      // Branded but malformed: fail the run loudly. Letting it fall through to
      // the V1 branch would silently rename the event, persist the envelope
      // rather than the payload, and mark the session committed on the spot.
      const violation = runtimeMessageViolation(msg);
      if (violation) {
        throw new AgentInvalidRequestError(`invalid RuntimeMessage: ${violation}`);
      }
      const v2 = msg as RuntimeMessage;
      return {
        protocol: 'v2',
        message: v2.payload as AgentMessage,
        eventType: v2.eventType,
        durable: v2.persistence === 'durable',
        conversational: v2.conversational ?? true,
        sessionCommitted: v2.sessionCommitted ?? false,
        usage: v2.usage,
        apiDurationMs: v2.apiDurationMs,
      };
    }
    const v1 = msg as AgentMessage;
    return {
      protocol: 'v1',
      message: v1,
      eventType: v1.type || 'message',
      durable: !MessageConverter.isTransientMessage(v1),
      conversational: v1.type === 'user' || v1.type === 'assistant',
      sessionCommitted: undefined,
      usage: undefined,
      apiDurationMs: undefined,
    };
  }

  /**
   * Flip the task's `committed` flag the first time the session is known to be
   * persisted, so a pending `cancelRun` may safely abort.
   *
   * V1 asks the executor's `isSessionCommitted` hook, falling back to "any
   * non-system message counts". V2 reads the flag off the envelope and does
   * *not* fall back: the payload is opaque, so the Claude-shaped heuristic would
   * be meaningless — and would wrongly commit on the very first progress event.
   */
  private async markCommittedIfNeeded(
    task: RunTaskState,
    normalized: NormalizedMessage,
    history: AgentMessage[],
  ): Promise<void> {
    if (task.committed) return;
    let committed: boolean;
    if (normalized.protocol === 'v2') {
      committed = normalized.sessionCommitted === true;
    } else {
      try {
        committed =
          typeof this.executor.isSessionCommitted === 'function'
            ? await this.waitForExecutor(
                task,
                Promise.resolve(this.executor.isSessionCommitted(normalized.message, history)),
              )
            : normalized.message.type !== 'system';
      } catch (err) {
        if (task.abortTimeoutError) throw err;
        this.logger.error('[AgentRuntime] isSessionCommitted threw, treating as not committed:', err);
        committed = false;
      }
    }
    if (committed) {
      task.committed = true;
      task.emitter.emit('commit');
    }
  }

  /**
   * Token usage for the run.
   *
   * A V2 executor declares it; the Claude-shaped extractor only ever sees V1
   * messages, so an opaque V2 payload that happens to resemble a `result`
   * message cannot be mined for numbers it never meant to report.
   */
  private resolveUsage(normalized: NormalizedMessage[]): RunUsage | undefined {
    let declared: RunUsage | undefined;
    for (const n of normalized) {
      if (n.usage) declared = n.usage;
    }
    if (declared) return declared;
    // Both extractors return undefined for an empty list, so a pure-V2 stream
    // resolves to undefined and a pure-V1 stream is byte-for-byte the old call.
    return MessageConverter.extractUsage(AgentRuntime.v1MessagesOf(normalized));
  }

  /** Pure model API time, resolved the same way as {@link resolveUsage}. */
  private resolveApiDurationMs(normalized: NormalizedMessage[]): number | undefined {
    let declared: number | undefined;
    for (const n of normalized) {
      if (n.apiDurationMs !== undefined) declared = n.apiDurationMs;
    }
    if (declared !== undefined) return declared;
    return MessageConverter.extractApiDurationMs(AgentRuntime.v1MessagesOf(normalized));
  }

  /**
   * The Claude-shaped messages in a stream. Keeping V2 out means an opaque
   * payload that happens to resemble a `result` message cannot be mined for
   * numbers it never meant to report.
   */
  private static v1MessagesOf(normalized: NormalizedMessage[]): AgentMessage[] {
    return normalized.filter((n) => n.protocol === 'v1').map((n) => n.message);
  }

  /**
   * Stamp a V2 record with its `conversational` declaration so reads can honour
   * it without inspecting the payload. V1 conversational status is still
   * derived from `type` on read, as before.
   *
   * The protocol stamp rides along so the declaration is attributable: without
   * it, a V1 record that already used `conversational` as its own extension
   * field would start being read as a V2 declaration after the upgrade, hiding
   * assistant messages or exposing system ones.
   */
  private annotateForStorage(normalized: NormalizedMessage): AgentMessage {
    if (normalized.protocol === 'v1') return normalized.message;
    const msg = normalized.message as AgentMessage & { eggExt?: Record<string, unknown> };
    return {
      ...msg,
      eggExt: {
        ...msg.eggExt,
        [RUNTIME_MESSAGE_PROTOCOL_KEY]: RUNTIME_MESSAGE_PROTOCOL,
        [RUNTIME_MESSAGE_CONVERSATIONAL_KEY]: normalized.conversational,
      },
    } as AgentMessage;
  }

  /**
   * Wait until the task reports that its session is committed, or the task
   * finishes on its own, or the timeout elapses. Rejects with
   * AgentTimeoutError on timeout. Resolves without error when the task ends
   * before committing — in that case the caller should re-read the run's
   * terminal status rather than trying to cancel further.
   */
  private waitForCommitted(task: RunTaskState, timeoutMs: number): Promise<void> {
    if (task.committed) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      // Handlers need to reference each other (cleanup must off() all of
      // commit / end / timer), which would force a forward reference if the
      // arrow functions referred to each other by name. Stash them on a
      // shared container so cleanup can read them by property access and the
      // source order stays linear.
      const refs: {
        timer?: ReturnType<typeof globalThis.setTimeout>;
        onCommit?: () => void;
        onEnd?: () => void;
      } = {};
      const cleanup = (): void => {
        if (refs.timer) clearTimeout(refs.timer);
        if (refs.onCommit) task.emitter.off('commit', refs.onCommit);
        if (refs.onEnd) task.emitter.off('end', refs.onEnd);
      };
      refs.onCommit = () => {
        cleanup();
        resolve();
      };
      refs.onEnd = () => {
        cleanup();
        resolve();
      };
      refs.timer = globalThis.setTimeout(() => {
        cleanup();
        reject(
          new AgentTimeoutError(`Timed out waiting ${timeoutMs}ms for executor session to be committed before cancel`),
        );
      }, timeoutMs);
      task.emitter.once('commit', refs.onCommit);
      task.emitter.once('end', refs.onEnd);
    });
  }

  /**
   * Build the per-run helper that mirrors a turn's transcript into thread
   * storage. The same helper backs every run path (sync/async/stream). It is
   * called once per message inside the run loop (so an OSS-polling observer
   * sees a running turn grow in real time) and once more on completion.
   *
   * **Single active run per thread.** Incremental mirroring assumes at most one
   * run is advancing a given thread at a time. This is already required by the
   * executor model — a thread maps to one resumable executor session (e.g. the
   * Claude Code SDK jsonl), which two concurrent runs would diverge regardless
   * of how the thread is mirrored. With per-message appends, concurrent runs on
   * one thread would additionally interleave their messages into a transcript
   * that cannot be resumed as a valid conversation. Callers must serialize runs
   * per thread (the typical "one conversation = one sequential thread" model);
   * the runtime does not enforce it.
   *
   * Semantics it guarantees, regardless of how often it is called:
   *
   * - **Commit gate** (default): nothing is written before the executor's
   *   session is committed (`task.committed`). If a run dies *before* committing
   *   — an abort or a mid-turn failure — the thread is left untouched so the
   *   next run starts fresh instead of trying to resume a session that was
   *   never created on disk. The gate is bypassed by `flush(true)`, used only on
   *   the *successful* completion path: a run that finished normally must
   *   persist its full transcript even if `task.committed` was never flipped
   *   (e.g. a system-only run, or a conservative custom `isSessionCommitted`),
   *   matching the pre-incremental behaviour where the success path appended
   *   unconditionally.
   * - **Input-once**: the user input messages are prepended exactly once, on
   *   the first write.
   * - **Append retries**: only advance the cursor after success. A lost
   *   response can hide a successful write, so check the full transcript
   *   for the run's record IDs before retrying. This requires a store that
   *   preserves eggExt and provides read-after-write consistency.
   * - **Storage filter**: `stream_event` deltas and
   *   `system/thinking_tokens` progress counters are never persisted.
   *
   * The persisted transcript is input messages followed by every non-transient
   * message emitted by the executor.
   */
  private createMessageFlusher(
    threadId: string,
    runId: string,
    input: CreateRunInput,
    task: RunTaskState,
    normalized: NormalizedMessage[],
  ): { flush: (force?: boolean) => Promise<void>; flushQuietly: () => Promise<void> } {
    let flushedCount = 0;
    let inputFlushed = false;
    let recordCount = 0;
    let retrying = false;

    const flush = async (force = false): Promise<void> => {
      if (!force && !task.committed) return;
      // Persistence follows the normalized view, read positionally. Not keyed by
      // the message object: a V2 payload is opaque and may be the very same
      // object yielded more than once, so identity is not a usable key.
      const pending = normalized
        .slice(flushedCount)
        .filter((n) => n.durable)
        .map((n) => this.annotateForStorage(n));
      const prefix = inputFlushed ? [] : MessageConverter.toAgentMessages(input.input.messages);
      // Record positions distinguish intentionally repeated messages with the same payload.
      const batch = [...prefix, ...pending].map((message, index) => ({
        ...message,
        eggExt: { ...message.eggExt, runtimeMessageId: runId + ':' + (recordCount + index) },
      }));
      const cursorAtRead = normalized.length;
      let toAppend = batch;
      if (retrying) {
        const thread = await this.store.getThread(threadId, { includeAllMessages: true });
        const stored = new Set(thread.messages.map((message) => message.eggExt?.runtimeMessageId));
        toAppend = batch.filter((message) => !stored.has(message.eggExt.runtimeMessageId));
      }
      if (toAppend.length > 0) {
        retrying = true;
        await this.store.appendMessages(threadId, toAppend);
      }
      retrying = false;
      recordCount += batch.length;
      flushedCount = cursorAtRead;
      inputFlushed = true;
    };

    // Gated, error-swallowing flush for the in-loop incremental path and the
    // abort/failure cleanup paths (never forces past the commit gate).
    const flushQuietly = async (): Promise<void> => {
      try {
        await flush();
      } catch (err) {
        this.logger.error('[AgentRuntime] failed to persist messages:', err);
      }
    };

    return { flush, flushQuietly };
  }

  /**
   * Push an aborted run to a terminal `cancelled` state when nobody else
   * will. Abort can be driven either by `cancelRun` — which already owns
   * the `in_progress → cancelling → cancelled` transition — or by an
   * external `AbortSignal` / `destroy()`, where the run would otherwise
   * stay stuck in `in_progress` forever.
   *
   * Behaviour:
   * - terminal status (completed/failed/cancelled/expired): no-op.
   * - executor did not stop within `abortTimeoutMs`: write `failed`, also from
   *   `cancelling`, so a syncRun caller gets the final status.
   * - `cancelling`: no-op, let `cancelRun` finish the transition.
   * - `in_progress` / `queued`: write `cancelling` then `cancelled`.
   *
   * Errors are swallowed so a store failure cannot mask the abort.
   */
  private async finaliseAbortedRun(runId: string, task: RunTaskState): Promise<void> {
    try {
      await this.runExclusiveStatusWrite(runId, async () => {
        const current = await this.store.getRun(runId);
        if (AgentRuntime.TERMINAL_RUN_STATUSES.has(current.status)) return;

        const rb = RunBuilder.fromRecord(current);
        if (task.abortTimeoutError) {
          await this.store.updateRun(runId, rb.fail(task.abortTimeoutError));
          return;
        }
        if (current.status === RunStatus.Cancelling) return;

        await this.store.updateRun(runId, rb.cancelling());
        await this.store.updateRun(runId, rb.cancel());
      });
      task.abortTimeoutUnstored = false;
    } catch (err) {
      task.abortTimeoutUnstored = task.abortTimeoutError !== undefined;
      this.logger.error('[AgentRuntime] failed to finalise aborted run:', err);
    }
  }

  /**
   * Forget a finished run task. A task whose abort timeout is not stored yet
   * stays registered: its executor may still be running, so a later cancelRun
   * has to retry the `failed` write. Without a task it would store `cancelled`.
   */
  private releaseTask(runId: string, task: RunTaskState): void {
    if (!task.abortTimeoutUnstored) this.runningTasks.delete(runId);
  }

  /**
   * Serialize read-check-write sequences on one run's status within this
   * AgentRuntime instance. `AgentStore.updateRun` is an unconditional
   * read-merge-write, so the run task and cancelRun (with its commit watchdog)
   * would otherwise act on a stale read and overwrite each other's verdict.
   * Each `fn` re-reads the run and decides from the stored status.
   *
   * Never wait for the executor, the commit or a task's promise inside `fn`:
   * cancelRun waits for the task, and the task needs this lock to finish. A
   * store call inside `fn` delays cancelRun until it settles, so the store has
   * to time out its own requests (oss-client does, after 60s by default).
   * Writers that go through another AgentRuntime instance are not serialized,
   * even when they share the store and run in this process.
   */
  private async runExclusiveStatusWrite<T>(runId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.runStatusWriteTails.get(runId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.runStatusWriteTails.set(runId, tail);

    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.runStatusWriteTails.get(runId) === tail) {
        this.runStatusWriteTails.delete(runId);
      }
    }
  }

  /**
   * Move the run from queued to in_progress. Returns the stored record without
   * writing when another actor has already moved the run out of queued
   * (cancelRun wrote cancelling, or its watchdog wrote failed). That actor owns
   * the run, so the caller must not start the executor.
   */
  private async startRun(runId: string, rb: RunBuilder): Promise<RunRecord | undefined> {
    return this.runExclusiveStatusWrite(runId, async () => {
      const current = await this.store.getRun(runId);
      if (current.status !== RunStatus.Queued) return current;
      await this.store.updateRun(runId, rb.start());
      return undefined;
    });
  }

  /**
   * Check, flush and complete as one critical section, so cancelRun or its
   * commit watchdog cannot write between the check and the completed write.
   *
   * Returns the stored record without completing in two cases, and the caller
   * then runs finaliseAbortedRun:
   * - another actor moved the run out of in_progress; that status stays.
   * - `signal` aborted before the final flush (an external signal or
   *   destroy(), which write no status). The record is still in_progress.
   *
   * The final flush is the point of no return. It can store the transcript of
   * a run that never committed, and AgentStore cannot remove messages, so once
   * it succeeds the run completes even if `signal` aborted in the meantime.
   */
  private async completeRun(
    runId: string,
    rb: RunBuilder,
    signal: AbortSignal,
    normalized: NormalizedMessage[],
    flush: (force?: boolean) => Promise<void>,
  ): Promise<RunRecord | undefined> {
    return this.runExclusiveStatusWrite(runId, async () => {
      const current = await this.store.getRun(runId);
      if (current.status !== RunStatus.InProgress || signal.aborted) return current;

      // Final flush on the success path: forces past the commit gate so a run
      // that finished normally always persists its full transcript even if it
      // never committed (a system-only run, or a conservative isSessionCommitted).
      // Usually a no-op tail since the loop already mirrored each message.
      // Errors propagate so a failed persist routes through the caller's catch.
      await flush(true);

      const usage = this.resolveUsage(normalized);
      await this.store.updateRun(runId, rb.complete(usage, this.resolveApiDurationMs(normalized)));
      return undefined;
    });
  }

  /**
   * Mark the run failed after a run task error. Skips the write once the run
   * has left queued/in_progress: cancelRun owns a cancelling run, and a
   * terminal status is final.
   */
  private async failRun(runId: string, err: Error): Promise<void> {
    await this.runExclusiveStatusWrite(runId, async () => {
      const current = await this.store.getRun(runId);
      if (current.status !== RunStatus.Queued && current.status !== RunStatus.InProgress) return;
      await this.store.updateRun(runId, RunBuilder.fromRecord(current).fail(err));
    });
  }

  private async *readEventsFromFile(filePath: string, afterSeq: number): AsyncGenerator<StreamEvent> {
    if (!existsSync(filePath)) return;
    const rl = createInterface({ input: createReadStream(filePath) });
    for await (const line of rl) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line) as StreamEvent;
        if (event.seq > afterSeq) {
          yield event;
        }
      } catch {
        // skip malformed lines
      }
    }
  }

  private async streamEventsToWriter(buffer: RunEventBuffer, writer: SSEWriter, lastSeq: number): Promise<void> {
    // Phase 1: Replay from JSONL file
    let lastWrittenSeq = lastSeq;
    for await (const event of this.readEventsFromFile(buffer.filePath, lastSeq)) {
      if (writer.closed) return;
      writer.writeEvent(event.type, event);
      lastWrittenSeq = event.seq;
    }

    if (buffer.done) {
      if (!writer.closed) writer.end();
      return;
    }

    // Phase 2: Real-time events via EventEmitter + heartbeat
    const queue: StreamEvent[] = [];
    let waitResolve: (() => void) | null = null;

    function onEvent(event?: StreamEvent): void {
      if (event) queue.push(event);
      waitResolve?.();
    }

    buffer.emitter.on('event', onEvent);

    try {
      // Catch-up: drain any events that arrived during Phase 1 file read
      for await (const event of this.readEventsFromFile(buffer.filePath, lastWrittenSeq)) {
        if (writer.closed) return;
        if (event.seq > lastWrittenSeq) {
          writer.writeEvent(event.type, event);
          lastWrittenSeq = event.seq;
        }
      }

      const waitForEvent = () =>
        new Promise<'event' | 'heartbeat'>((resolve) => {
          waitResolve = () => resolve('event');
          setTimeout(resolve, HEARTBEAT_INTERVAL_MS, 'heartbeat');
        });

      while (!buffer.done || queue.length > 0) {
        while (queue.length > 0) {
          const event = queue.shift()!;
          if (event.seq > lastWrittenSeq) {
            if (writer.closed) return;
            writer.writeEvent(event.type, event);
            lastWrittenSeq = event.seq;
          }
        }

        if (buffer.done) break;
        if (writer.closed) return;

        const reason = await waitForEvent();
        waitResolve = null;
        if (reason === 'heartbeat' && queue.length === 0 && !buffer.done) {
          if (writer.closed) return;
          writer.writeComment('keepalive');
        }
      }
    } finally {
      buffer.emitter.off('event', onEvent);
    }

    if (!writer.closed) writer.end();
  }

  async getRun(runId: string): Promise<RunObject> {
    const run = await this.store.getRun(runId);
    return RunBuilder.fromRecord(run).snapshot();
  }

  /**
   * Resolve the most recent run created on a thread. Returns `{ runId: null }`
   * when the thread exists but has no recorded run (e.g. threads created
   * before run tracking, or with no runs yet). Throws AgentNotFoundError when
   * the thread does not exist.
   */
  async getLatestRunId(threadId: string): Promise<{ threadId: string; runId: string | null }> {
    const runId = await this.store.getLatestRunId(threadId);
    return { threadId, runId };
  }

  /**
   * Cancel a running task. The call blocks until either (a) the executor
   * reports its session is safely committed to storage, and the task has
   * been aborted and the thread persisted, or (b) the commit watchdog times
   * out, in which case the run is marked `failed` (not `cancelled`) and
   * AgentTimeoutError is thrown to the caller. A run that reaches a terminal
   * status before cancelRun writes `cancelling` keeps it, and cancelRun
   * returns that snapshot.
   *
   * An executor that does not stop within `abortTimeoutMs` after the abort also
   * marks the run `failed` and throws AgentTimeoutError. That executor may still
   * be running, so a new run on the same thread can overlap with it.
   *
   * The hold is there to guarantee that whatever user input the thread
   * records on abort is also present in the executor's own persistent
   * session (e.g. Claude Code SDK jsonl), so a subsequent resume request
   * on the same thread doesn't diverge from a session that was never
   * actually written.
   */
  async cancelRun(runId: string): Promise<RunObject> {
    const run = await this.store.getRun(runId);
    if (AgentRuntime.TERMINAL_RUN_STATUSES.has(run.status)) {
      throw new AgentConflictError(`Cannot cancel run with status '${run.status}'`);
    }

    // The run task may have finished since the read above: re-read under the
    // status lock and return a terminal status as is. A repeat call finds the
    // run already cancelling and has nothing to write.
    const finished = await this.runExclusiveStatusWrite(runId, async () => {
      const current = await this.store.getRun(runId);
      if (AgentRuntime.TERMINAL_RUN_STATUSES.has(current.status)) return current;
      if (current.status !== RunStatus.Cancelling) {
        await this.store.updateRun(runId, RunBuilder.fromRecord(current).cancelling());
      }
      return undefined;
    });
    if (finished) {
      return RunBuilder.fromRecord(finished).snapshot();
    }

    const task = this.runningTasks.get(runId);
    if (task) {
      if (!task.committed && !task.abortTimeoutError) {
        this.logger.info(
          '[AgentRuntime] cancelRun %s holding up to %dms for executor session to commit',
          runId,
          this.cancelCommitTimeoutMs,
        );
        try {
          await this.waitForCommitted(task, this.cancelCommitTimeoutMs);
        } catch (err) {
          // Commit watchdog timed out. Mark the run as failed *before*
          // aborting so the execution path's finaliseAbortedRun sees a
          // terminal status and skips the cancelled transition. The thread
          // is left untouched because task.committed is still false.
          this.logger.error(
            '[AgentRuntime] cancelRun %s timed out after %dms waiting for executor to commit; marking run failed and leaving thread untouched',
            runId,
            this.cancelCommitTimeoutMs,
          );
          try {
            await this.runExclusiveStatusWrite(runId, async () => {
              const current = await this.store.getRun(runId);
              if (current.status !== RunStatus.Cancelling) return;
              await this.store.updateRun(runId, RunBuilder.fromRecord(current).fail(err as Error));
            });
          } catch (storeErr) {
            this.logger.error('[AgentRuntime] failed to mark run failed after cancel timeout:', storeErr);
          }
          task.abortController.abort();
          await task.promise.catch(() => {
            /* ignore */
          });
          throw err;
        }
      }
      task.abortController.abort();
      await task.promise.catch(() => {
        /* ignore */
      });
      if (task.abortTimeoutError) {
        this.logger.error(
          '[AgentRuntime] cancelRun %s timed out after %dms waiting for executor to stop',
          runId,
          this.abortTimeoutMs,
        );
        // The run task already stored failed. This retries if that write was lost.
        await this.finaliseAbortedRun(runId, task);
        this.releaseTask(runId, task);
        throw task.abortTimeoutError;
      }
    }

    return this.runExclusiveStatusWrite(runId, async () => {
      const freshRun = await this.store.getRun(runId);
      const rb = RunBuilder.fromRecord(freshRun);
      if (AgentRuntime.TERMINAL_RUN_STATUSES.has(freshRun.status)) {
        return rb.snapshot();
      }

      try {
        // When another instance owns the run, its start write can land after
        // cancelling and restore in_progress. The cancel still applies.
        rb.cancelling();
        await this.store.updateRun(runId, rb.cancel());
      } catch (err) {
        this.logger.error('[AgentRuntime] failed to write cancelled state after cancelling:', err);
        const fallback = await this.store.getRun(runId);
        return RunBuilder.fromRecord(fallback).snapshot();
      }

      return rb.snapshot();
    });
  }

  async waitForPendingTasks(): Promise<void> {
    if (this.runningTasks.size) {
      const pending = Array.from(this.runningTasks.values()).map((t) => t.promise);
      await Promise.allSettled(pending);
    }
  }

  async destroy(): Promise<void> {
    for (const task of this.runningTasks.values()) {
      task.abortController.abort();
    }
    await this.waitForPendingTasks();

    for (const buffer of this.runBuffers.values()) {
      buffer.emitter.removeAllListeners();
    }
    this.runBuffers.clear();

    if (this.store.destroy) {
      await this.store.destroy();
    }
  }

  static create(options: AgentRuntimeOptions): AgentRuntime {
    return new AgentRuntime(options);
  }
}
