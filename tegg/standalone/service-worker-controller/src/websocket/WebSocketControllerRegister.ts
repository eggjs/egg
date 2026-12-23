import type { IncomingMessage } from 'node:http';
import { type Duplex } from 'node:stream';

import { CONTROLLER_META_DATA, ControllerType, type Next } from '@eggjs/controller-decorator';
import { RouterConflictError, type ControllerRegister } from '@eggjs/controller-runtime';
import type { RootProtoManager } from '@eggjs/controller-runtime';
import {
  WebSocketControllerRuntime,
  WebSocketEventStream,
  type WebSocketRoute,
  type WebSocketControllerMetadata,
  type WebSocketRouteMethodMeta,
  createWebSocketRoutes,
  getWebSocketMethodHosts,
  getWebSocketMethodMiddlewares,
  getWebSocketMethodName,
  getWebSocketMethodRealPath,
  matchWebSocketRoute,
  waitForWebSocketClose,
  WEBSOCKET_INTERNAL_ERROR_CODE,
  WEBSOCKET_INTERNAL_ERROR_REASON,
} from '@eggjs/controller-runtime/lib/impl/websocket/WebSocketRuntime';
import { FrameworkErrorFormatter } from '@eggjs/errors';
import type { EggPrototype } from '@eggjs/metadata';
import { Router as KoaRouter } from '@eggjs/router';
import { EggContainerFactory } from '@eggjs/tegg-runtime';
import { type WebSocketUpgradeEvent } from '@eggjs/tegg-types/standalone';
import { createWebSocketStream, type RawData, WebSocket, WebSocketServer } from 'ws';

import { ServiceWorkerWebSocketContext } from './ServiceWorkerWebSocketContext.ts';

const noop = () => {
  // noop
};

type Middleware = (ctx: ServiceWorkerWebSocketContext, next: Next) => Promise<void>;

export class WebSocketControllerRegister implements ControllerRegister {
  private readonly checkRouters: Map<string, KoaRouter>;
  private readonly webSocketServer: WebSocketServer;
  private controllerProtos: EggPrototype[] = [];
  private routes: Array<WebSocketRoute<EggPrototype>> = [];

  addControllerProto(proto: EggPrototype): void {
    this.controllerProtos.push(proto);
  }

  constructor() {
    this.checkRouters = new Map();
    this.checkRouters.set('default', new KoaRouter({ sensitive: true }));
    this.webSocketServer = new WebSocketServer({ noServer: true });
  }

  register(): Promise<void> {
    return Promise.resolve();
  }

  doRegister(rootProtoManager: RootProtoManager): void {
    this.routes = createWebSocketRoutes(
      this.controllerProtos,
      (proto) => proto.getMetaData(CONTROLLER_META_DATA) as WebSocketControllerMetadata,
      (controllerMeta, methodMeta) => this.checkDuplicate(controllerMeta, methodMeta),
    );

    for (const route of this.routes) {
      rootProtoManager.registerRootProto(
        'GET',
        (ctx) => {
          if (route.regexp.test(ctx.path)) {
            return route.controllerProto;
          }
        },
        route.host || '',
      );
    }
  }

  close(): void {
    for (const client of this.webSocketServer.clients) client.terminate();
    this.webSocketServer.close();
    this.routes = [];
    this.controllerProtos = [];
    this.checkRouters.clear();
  }

  async handleUpgrade(event: WebSocketUpgradeEvent): Promise<boolean> {
    const url = this.createURL(event.request);
    let matched: { route: WebSocketRoute<EggPrototype>; params: Record<string, string> } | undefined;
    try {
      matched = matchWebSocketRoute(this.routes, url.pathname, event.request.headers.host);
    } catch (error) {
      if (error instanceof URIError) {
        console.warn('[tegg/websocket] reject malformed request path:', event.request.url);
        WebSocketControllerRegister.rejectSocket(event.socket, 400, 'Bad Request');
        return true;
      }
      throw error;
    }
    if (!matched) {
      return false;
    }

    // The socket can close while the event context is being initialized.
    if (event.socket.destroyed) return true;

    await new Promise<void>((resolve) => {
      // Invalid handshakes close the socket without invoking the upgrade callback.
      event.socket.once('close', resolve);
      this.webSocketServer.handleUpgrade(event.request, event.socket, event.head, (webSocket) => {
        event.socket.off('close', resolve);
        this.handleConnection(matched.route, matched.params, url, event.request, webSocket)
          .then(resolve)
          .catch((error) => {
            console.error('[tegg/websocket] handle connection failed:', error);
            if (webSocket.readyState === WebSocket.OPEN || webSocket.readyState === WebSocket.CONNECTING) {
              webSocket.close(WEBSOCKET_INTERNAL_ERROR_CODE, WEBSOCKET_INTERNAL_ERROR_REASON);
            }
            resolve();
          });
      });
    });
    return true;
  }

  static rejectSocket(socket: Duplex, status: number, message: string): void {
    if (socket.destroyed) {
      return;
    }
    const body = message;
    socket.end(
      `HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
    );
  }

  private checkDuplicate(controllerMeta: WebSocketControllerMetadata, methodMeta: WebSocketRouteMethodMeta) {
    let router = this.checkRouters.get('default')!;
    const hosts = getWebSocketMethodHosts(controllerMeta, methodMeta) || [];
    if (!hosts.length) {
      this.checkDuplicateInRouter(router, controllerMeta, methodMeta);
      this.registerToRouter(router, controllerMeta, methodMeta);
      return;
    }

    hosts.forEach((host) => {
      router = this.checkRouters.get(host)!;
      if (!router) {
        router = new KoaRouter({ sensitive: true });
        this.checkRouters.set(host, router);
      }
      this.checkDuplicateInRouter(router, controllerMeta, methodMeta);
      this.registerToRouter(router, controllerMeta, methodMeta);
    });
  }

  private registerToRouter(
    router: KoaRouter,
    controllerMeta: WebSocketControllerMetadata,
    methodMeta: WebSocketRouteMethodMeta,
  ) {
    const methodRealPath = getWebSocketMethodRealPath(controllerMeta, methodMeta);
    const methodName = getWebSocketMethodName(controllerMeta, methodMeta);
    router.get(methodName, methodRealPath, noop);
  }

  private checkDuplicateInRouter(
    router: KoaRouter,
    controllerMeta: WebSocketControllerMetadata,
    methodMeta: WebSocketRouteMethodMeta,
  ) {
    const methodRealPath = getWebSocketMethodRealPath(controllerMeta, methodMeta);
    const matched = router.match(methodRealPath, 'GET');
    const methodName = getWebSocketMethodName(controllerMeta, methodMeta);
    if (matched.route) {
      const [layer] = matched.path;
      const err = new RouterConflictError(
        `register websocket controller ${methodName} failed, ${controllerMeta.type} ${methodRealPath} is conflict with exists rule ${layer.path}`,
      );
      throw FrameworkErrorFormatter.formatError(err);
    }
  }

  private createURL(req: IncomingMessage): URL {
    const host = req.headers.host || 'localhost';
    return new URL(req.url || '/', `http://${host}`);
  }

  private async handleConnection(
    route: WebSocketRoute<EggPrototype>,
    params: Record<string, string>,
    url: URL,
    req: IncomingMessage,
    webSocket: WebSocket,
  ) {
    const closeHandled = waitForWebSocketClose(webSocket, (error) => {
      console.error('[tegg/websocket] socket error while waiting for close:', error);
    });
    const webSocketCtx = new ServiceWorkerWebSocketContext({
      socket: webSocket,
      request: req,
      url,
      params,
    });
    const fetchEvents =
      route.controllerMeta.type === ControllerType.WEBSOCKET_FETCH
        ? new WebSocketEventStream<RawData, Buffer>(webSocket)
        : undefined;
    const runtime = new WebSocketControllerRuntime<WebSocket, RawData, Buffer>({
      context: {
        context: webSocketCtx,
        socket: webSocket,
        params: webSocketCtx.params,
        query: webSocketCtx.query,
        queries: webSocketCtx.queries,
        headers: webSocketCtx.headers,
        request: webSocketCtx.request,
      },
      createWebSocketStream,
      logger: {
        debug: (message) => console.debug(`[tegg/websocket] ${message}`),
        error: (message, error) => console.error(`[tegg/websocket] ${message}:`, error || ''),
      },
    });
    const methodMiddlewares = getWebSocketMethodMiddlewares(
      route.controllerMeta,
      route.methodMeta,
    ) as unknown as Middleware[];
    let invoked = false;
    const handler = async (_ctx: ServiceWorkerWebSocketContext, next: Next) => {
      invoked = true;
      const { controllerProto, controllerMeta, methodMeta } = route;
      const { obj } = await EggContainerFactory.getOrCreateEggObject(controllerProto, controllerProto.name);
      if (controllerMeta.type === ControllerType.WEBSOCKET_FETCH) {
        if (!('methodType' in methodMeta) || !fetchEvents) throw new TypeError('Invalid WebSocket Fetch route');
        await runtime.invokeFetchController(obj, controllerMeta, methodMeta, fetchEvents);
      } else {
        await runtime.invokeController(obj, controllerMeta, methodMeta);
      }
      await next();
    };

    try {
      await this.compose([...methodMiddlewares, handler])(webSocketCtx, async () => {
        // final middleware
      });
      if (!invoked) {
        console.debug(`[tegg/websocket] ${route.methodName} was short-circuited by middleware`);
      }
      await closeHandled;
    } finally {
      fetchEvents?.dispose();
    }
  }

  private compose(middlewares: Middleware[]) {
    return async (ctx: ServiceWorkerWebSocketContext, next: Next) => {
      let index = -1;
      const dispatch = async (i: number): Promise<void> => {
        if (i <= index) {
          throw new Error('next() called multiple times');
        }
        index = i;
        const fn = middlewares[i] || next;
        if (!fn) {
          return;
        }
        await fn(ctx, () => dispatch(i + 1));
      };
      await dispatch(0);
    };
  }
}
