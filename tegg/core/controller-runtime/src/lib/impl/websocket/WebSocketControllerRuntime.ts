import assert from 'node:assert';
import { type Duplex, pipeline, type Readable } from 'node:stream';

import {
  type WebSocketControllerMeta,
  type WebSocketFetchControllerMeta,
  type WebSocketFetchMethodMeta,
  type WebSocketMethodMeta,
  WebSocketParamType,
  type WebSocketPathParamMeta,
  type WebSocketQueriesParamMeta,
  type WebSocketQueryParamMeta,
} from '@eggjs/controller-decorator';
import { TimerUtil } from '@eggjs/tegg-common-util';

import {
  WEBSOCKET_INTERNAL_ERROR_CODE,
  WEBSOCKET_INTERNAL_ERROR_REASON,
  type WebSocketEventStream,
  WebSocketFetchSession,
  type WebSocketSessionSocket,
} from './WebSocketFetchSession.ts';
import type { WebSocketControllerMetadata, WebSocketRouteMethodMeta } from './WebSocketRouteRegistry.ts';

interface MethodPayload {
  getWebSocketStream?: () => Duplex;
  close?: (code?: number, reason?: string | Buffer) => void;
  data?: unknown;
  error?: Error;
  closeCode?: number;
  closeReason?: unknown;
}

export interface WebSocketRuntimeContext<Socket extends WebSocketSessionSocket> {
  context: unknown;
  socket: Socket;
  params: Record<string, string>;
  query: Record<string, unknown>;
  queries: Record<string, unknown[]>;
  headers: unknown;
  request: unknown;
}

export interface WebSocketRuntimeLogger {
  debug(message: string): void;
  error(message: string, error?: Error): void;
}

export interface WebSocketControllerRuntimeOptions<Socket extends WebSocketSessionSocket> {
  context: WebSocketRuntimeContext<Socket>;
  createWebSocketStream(socket: Socket): Duplex;
  logger: WebSocketRuntimeLogger;
  runInContext?: <T>(callback: () => Promise<T>) => Promise<T>;
}

export class WebSocketControllerRuntime<Socket extends WebSocketSessionSocket, Data = unknown, CloseReason = Buffer> {
  private readonly options: WebSocketControllerRuntimeOptions<Socket>;

  constructor(options: WebSocketControllerRuntimeOptions<Socket>) {
    this.options = options;
  }

  async invokeController(
    realObj: object,
    controllerMeta: WebSocketControllerMeta,
    methodMeta: WebSocketMethodMeta,
  ): Promise<void> {
    let webSocketStream: Duplex | undefined;
    const getWebSocketStream = () => {
      if (!webSocketStream) {
        webSocketStream = this.options.createWebSocketStream(this.options.context.socket);
      }
      return webSocketStream;
    };
    const result = await this.invokeMethod(realObj, controllerMeta, methodMeta, { getWebSocketStream });
    this.pipeResponseStream(result, getWebSocketStream);
  }

  async invokeFetchController(
    realObj: object,
    controllerMeta: WebSocketFetchControllerMeta,
    methodMeta: WebSocketFetchMethodMeta,
    events: WebSocketEventStream<Data, CloseReason>,
  ): Promise<void> {
    const invokeMethod = (
      targetMethodMeta: WebSocketFetchMethodMeta | undefined,
      payload: MethodPayload = {},
    ): Promise<unknown> | undefined => {
      if (!targetMethodMeta) {
        return undefined;
      }
      return this.invokeMethod(realObj, controllerMeta, targetMethodMeta, {
        close: session.close,
        ...payload,
      });
    };
    const session: WebSocketFetchSession<Data, CloseReason> = new WebSocketFetchSession({
      socket: this.options.context.socket,
      events,
      runInContext: this.options.runInContext,
      onConnection: controllerMeta.connectionMethod ? () => invokeMethod(controllerMeta.connectionMethod) : undefined,
      onOpen: controllerMeta.openMethod ? () => invokeMethod(controllerMeta.openMethod) : undefined,
      onData: (data) => invokeMethod(methodMeta, { data }),
      onError: controllerMeta.errorMethod ? (error) => invokeMethod(controllerMeta.errorMethod, { error }) : undefined,
      onClose: controllerMeta.closeMethod
        ? (closeCode, closeReason) => invokeMethod(controllerMeta.closeMethod, { closeCode, closeReason })
        : undefined,
      logError: (message, error) => this.options.logger.error(message, error),
      logDebug: (message) => this.options.logger.debug(message),
      isFatalError: (error) => error instanceof TimerUtil.TimeoutError,
    });
    await session.run();
  }

  private async invokeMethod(
    realObj: object,
    controllerMeta: WebSocketControllerMetadata,
    methodMeta: WebSocketRouteMethodMeta,
    payload: MethodPayload,
  ): Promise<unknown> {
    const realMethod = Reflect.get(realObj, methodMeta.name) as (...args: unknown[]) => unknown;
    const args = this.buildMethodArgs(methodMeta, payload);
    const timeout = methodMeta.timeout ?? controllerMeta.timeout;
    try {
      return await TimerUtil.timeout(async () => await Reflect.apply(realMethod, realObj, args), timeout);
    } catch (error) {
      if (error instanceof TimerUtil.TimeoutError) {
        this.options.logger.error(
          `${controllerMeta.type} ${controllerMeta.controllerName}.${methodMeta.name} timed out after ${timeout}ms`,
          error,
        );
      }
      throw error;
    }
  }

  private buildMethodArgs(methodMeta: WebSocketRouteMethodMeta, payload: MethodPayload): unknown[] {
    const indexes = Array.from(methodMeta.paramMap.keys());
    if (methodMeta.contextParamIndex !== undefined) {
      indexes.push(methodMeta.contextParamIndex);
    }
    const args = Array.from<unknown>({ length: Math.max(-1, ...indexes) + 1 });
    if (methodMeta.contextParamIndex !== undefined) {
      args[methodMeta.contextParamIndex] = this.options.context.context;
    }
    for (const [index, param] of methodMeta.paramMap) {
      switch (param.type) {
        case WebSocketParamType.PARAM: {
          const pathParam = param as WebSocketPathParamMeta;
          args[index] = this.options.context.params[pathParam.name];
          break;
        }
        case WebSocketParamType.QUERY: {
          const queryParam = param as WebSocketQueryParamMeta;
          args[index] = this.options.context.query[queryParam.name];
          break;
        }
        case WebSocketParamType.QUERIES: {
          const queryParam = param as WebSocketQueriesParamMeta;
          args[index] = this.options.context.queries[queryParam.name] || [];
          break;
        }
        case WebSocketParamType.HEADERS:
          args[index] = this.options.context.headers;
          break;
        case WebSocketParamType.REQUEST:
          args[index] = this.options.context.request;
          break;
        case WebSocketParamType.SOCKET:
          args[index] = this.options.context.socket;
          break;
        case WebSocketParamType.STREAM:
          assert(payload.getWebSocketStream, '@WebSocketStream can not be used here');
          args[index] = payload.getWebSocketStream();
          break;
        case WebSocketParamType.DATA:
          args[index] = payload.data;
          break;
        case WebSocketParamType.CLOSE:
          args[index] = payload.close;
          break;
        case WebSocketParamType.ERROR:
          args[index] = payload.error;
          break;
        case WebSocketParamType.CLOSE_CODE:
          args[index] = payload.closeCode;
          break;
        case WebSocketParamType.CLOSE_REASON:
          args[index] = payload.closeReason;
          break;
        default:
          assert.fail('never arrive');
      }
    }
    return args;
  }

  private pipeResponseStream(result: unknown, getWebSocketStream: () => Duplex): void {
    if (!this.isReadableStream(result)) {
      return;
    }
    pipeline(result, getWebSocketStream(), (error) => {
      if (!error || this.options.context.socket.readyState >= 2) {
        return;
      }
      this.options.logger.error('WebSocket response stream pipeline failed', error);
      this.options.context.socket.close(WEBSOCKET_INTERNAL_ERROR_CODE, WEBSOCKET_INTERNAL_ERROR_REASON);
    });
  }

  private isReadableStream(result: unknown): result is Readable {
    return !!result && typeof (result as Readable).pipe === 'function';
  }
}
