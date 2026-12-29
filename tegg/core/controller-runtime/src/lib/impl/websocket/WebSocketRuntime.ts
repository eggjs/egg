import { AsyncLocalStorage } from 'node:async_hooks';

import {
  WebSocketEventStream as RuntimeEventStream,
  type WebSocketSessionEvent,
  type WebSocketSessionSocket,
} from './WebSocketFetchSession.ts';
import { matchWebSocketRoute as matchRoute, type WebSocketRoute } from './WebSocketRouteRegistry.ts';

export {
  type WebSocketRoute,
  type WebSocketControllerMetadata,
  type WebSocketRouteMethodMeta,
  createWebSocketRoutes,
  getWebSocketMethodHosts,
  getWebSocketMethodMiddlewares,
  getWebSocketMethodName,
  getWebSocketMethodRealPath,
} from './WebSocketRouteRegistry.ts';
export { WebSocketControllerRuntime } from './WebSocketControllerRuntime.ts';
export {
  waitForWebSocketClose,
  WEBSOCKET_INTERNAL_ERROR_CODE,
  WEBSOCKET_INTERNAL_ERROR_REASON,
} from './WebSocketFetchSession.ts';

type NextEvent<Data, Reason> = IteratorResult<WebSocketSessionEvent<Data, Reason>>;

/**
 * The base stream discards unread errors together with messages on close.
 * Remember only outstanding errors, so that each one is delivered once.
 */
export class WebSocketEventStream<Data = unknown, Reason = Buffer> extends RuntimeEventStream<Data, Reason> {
  readonly #socket: WebSocketSessionSocket;
  readonly #errors: Error[] = [];
  #deferredClose?: NextEvent<Data, Reason>;
  #closed = false;

  constructor(socket: WebSocketSessionSocket) {
    super(socket);
    this.#socket = socket;
    socket.on('error', this.#rememberError);
    super.onSocketClose(() => {
      this.#closed = true;
      socket.removeListener('error', this.#rememberError);
    });
  }

  readonly #rememberError = (error: Error) => {
    this.#errors.push(error);
  };

  override get closed(): boolean {
    return this.#closed;
  }

  override onSocketClose(listener: () => void): () => void {
    // Socket emitters can run outside the responding app's TeggScope.
    return super.onSocketClose(AsyncLocalStorage.bind(listener));
  }

  override async next(): Promise<NextEvent<Data, Reason>> {
    const event = this.#deferredClose ?? (await super.next());
    if (event.done) return event;
    if (event.value.type === 'error') this.#errors.shift();
    if (event.value.type === 'close') {
      const error = this.#errors.shift();
      if (error) {
        this.#deferredClose = event;
        return { done: false, value: { type: 'error', error } };
      }
      this.#deferredClose = undefined;
    }
    return event;
  }

  override dispose(): void {
    this.#socket.removeListener('error', this.#rememberError);
    this.#errors.length = 0;
    this.#deferredClose = undefined;
    super.dispose();
  }
}

/** Preserve route priority and explicitly configured ports for bracketed IPv6 hosts. */
export function matchWebSocketRoute<Proto>(
  routes: WebSocketRoute<Proto>[],
  pathname: string,
  host: string | undefined,
): { route: WebSocketRoute<Proto>; params: Record<string, string> } | undefined {
  if (!host?.startsWith('[')) return matchRoute(routes, pathname, host);
  const hostname = host.replace(/\]:\d+$/, ']');
  for (const route of routes) {
    if (route.host && route.host !== host && route.host !== hostname) continue;
    const match = matchRoute([route], pathname, route.host);
    if (match) return match;
  }
}
