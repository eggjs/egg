import http, { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

import type { McpRouter, McpServerRegistration } from '@eggjs/controller-runtime';
import { MCPServerHelper } from '@eggjs/controller-runtime';
import { MCPProtocols } from '@eggjs/tegg';
import type { MCPControllerMeta, MCPPromptMeta, MCPToolMeta, EggContext } from '@eggjs/tegg';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest, isJSONRPCRequest } from '@modelcontextprotocol/sdk/types.js';
import type { JSONRPCMessage, MessageExtraInfo } from '@modelcontextprotocol/sdk/types.js';
import contentType from 'content-type';
import type { Application, Context, Router } from 'egg';
import compose from 'koa-compose';
import getRawBody from 'raw-body';

import { MCPConfig } from './MCPConfig.ts';

export interface MCPControllerHook {
  // SSE
  preSSEInitHandle?: (ctx: Context, transport: SSEServerTransport, router: EggMcpRouter) => Promise<void>;
  preHandleInitHandle?: (ctx: Context) => Promise<void>;

  // STREAM
  preHandle?: (ctx: Context) => Promise<void>;
  onStreamSessionInitialized?: (
    ctx: Context,
    transport: StreamableHTTPServerTransport,
    server: McpServer,
    router: EggMcpRouter,
    serverName?: string,
  ) => Promise<void>;

  // COMMON
  preProxy?: (ctx: Context, proxyReq: http.IncomingMessage, proxyResp: http.ServerResponse) => Promise<void>;
  schemaLoader?: (
    controllerMeta: MCPControllerMeta,
    meta: MCPPromptMeta | MCPToolMeta,
  ) => Promise<Parameters<McpServer['tool']>['2']>;
  checkAndRunProxy?: (ctx: Context, type: MCPProtocols, sessionId: string, serverName?: string) => Promise<boolean>;

  // middleware
  middlewareStart?: (ctx: Context) => Promise<void>;
  middlewareEnd?: (ctx: Context) => Promise<void>;
  middlewareError?: (ctx: Context, e: Error) => Promise<void>;
}

class InnerSSEServerTransport extends SSEServerTransport {
  // Capture the owning router so send() (driven by the MCP SDK, often
  // outside any ALS frame) resolves the correct app's request map directly.
  router?: EggMcpRouter;

  async send(message: JSONRPCMessage): Promise<void> {
    let err: null | Error = null;
    try {
      await super.send(message);
    } catch (e) {
      err = e as Error;
    } finally {
      const map = this.router?.sseTransportsRequestMap.get(this);
      if (map && 'id' in message) {
        const { resolve, reject } = map[message.id!] ?? {};
        if (resolve) {
          if (err) {
            reject(err);
          } else {
            resolve(null);
          }
          delete map[String(message.id)];
        }
      }
    }
  }
}

/** Mounts the Egg MCP transports for collected controller registrations. */
export class EggMcpRouter implements McpRouter {
  readonly hooks: MCPControllerHook[] = [];

  addHook(hook: MCPControllerHook): void {
    this.hooks.push(hook);
  }

  readonly app: Application;
  private readonly router: Router;
  mcpConfig: MCPConfig;

  transports: Record<string, InnerSSEServerTransport> = Object.create(null);
  sseConnections: Map<string, { res: ServerResponse; intervalId: NodeJS.Timeout }> = new Map();
  mcpServerHelperMap: Record<string, () => MCPServerHelper> = {};
  private streamServers: Partial<Record<string, { close(): Promise<void> }>> = Object.create(null);
  private streamServerNames: Partial<Record<string, string>> = Object.create(null);
  private readonly activeStreamRequests = new WeakMap<StreamableHTTPServerTransport, number>();
  private streamCleanupTimers: Partial<Record<string, NodeJS.Timeout>> = Object.create(null);
  private readonly streamClosePromises = new WeakMap<StreamableHTTPServerTransport, Promise<void>>();
  streamTransports: Record<string, StreamableHTTPServerTransport> = Object.create(null);
  pingIntervals: Record<string, NodeJS.Timeout> = Object.create(null);
  sseTransportsRequestMap: Map<
    SSEServerTransport,
    Record<
      string,
      {
        resolve: (value: PromiseLike<null> | null) => void;
        reject: (reason?: any) => void;
      }
    >
  > = new Map();

  // Route handlers build request-specific MCP servers from these records.
  private registrations: Record<string, McpServerRegistration> = {};

  // Optional: resolved + composed lazily on the first request (see
  // `composeGlobalMiddleware`), so it stays undefined until then.
  globalMiddlewares?: compose.ComposedMiddleware<EggContext>;

  constructor(app: Application) {
    this.app = app;
    this.router = app.router;
    this.mcpConfig = new MCPConfig(app.config.mcp);
  }

  registerServer(reg: McpServerRegistration): void {
    const serverName = reg.serverName;
    // The unnamed server uses the base MCP paths.
    const name = serverName === 'default' ? undefined : serverName;
    this.registrations[serverName] = reg;
    this.mcpServerHelperMap[serverName] = () => {
      return new MCPServerHelper({
        name: reg.controllerMeta.name ?? `chair-mcp-${name ?? this.app.name}-server`,
        version: reg.controllerMeta.version ?? '1.0.0',
        eggContainerFactory: this.app.eggContainerFactory,
        getControllerContext: () => this.app.currentContext,
        hooks: this.hooks,
      });
    };
    this.mcpStatelessStreamServerInit(name);
    this.mcpStreamServerInit(name);
    this.mcpServerInit(name);
    this.mcpServerRegister(name);
    if (name) {
      this.mcpConfig.setMultipleServerPath(this.app, name);
    }
  }

  mcpStatelessStreamServerInit(name?: string): void {
    const mw = this.composeGlobalMiddleware(() => (this.app.middleware as any).teggCtxLifecycleMiddleware());
    const initHandler = async (ctx: Context) => {
      // Create fresh transport and server per request
      // MCP SDK >= 1.26 requires stateless transports to be single-use
      const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      const mcpServerHelper = this.mcpServerHelperMap[name ?? 'default']();
      const registerEntry = this.registrations[name ?? 'default'];
      if (registerEntry) {
        for (const tool of registerEntry.tools) {
          await mcpServerHelper.mcpToolRegister(tool.proto, tool.meta);
        }
        for (const resource of registerEntry.resources) {
          await mcpServerHelper.mcpResourceRegister(resource.proto, resource.meta);
        }
        for (const prompt of registerEntry.prompts) {
          await mcpServerHelper.mcpPromptRegister(prompt.proto, prompt.meta);
        }
      }
      await mcpServerHelper.server.connect(transport);
      const onmessage = transport.onmessage;
      transport.onmessage = async (message: JSONRPCMessage, extra?: MessageExtraInfo) => {
        if (this.app.currentContext) {
          this.app.currentContext.mcpArg = message;
        }
        await Promise.resolve(onmessage?.(message, extra));
      };
      for (const hook of this.hooks) {
        await hook.preHandle?.(this.app.currentContext!);
      }
      ctx.respond = false;
      await ctx.app.ctxStorage.run(ctx, async () => {
        await mw(ctx, async () => {
          try {
            await transport.handleRequest(ctx.req, ctx.res);
            await this.waitResponseClosed(ctx.res);
          } finally {
            await mcpServerHelper.server.close();
            await transport.close();
          }
        });
      });
      return;
    };
    this.router.post('chairMcpStatelessStreamInit', this.mcpConfig.getStatelessStreamPath(name), initHandler);
    // stateless 只支持 post
    const notHandler = async (ctx: Context) => {
      ctx.status = 405;
      ctx.body = {
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Method not allowed.',
        },
        id: null,
      };
    };
    this.router.get('chairMcpStatelessStreamInit', this.mcpConfig.getStatelessStreamPath(name), notHandler);
    this.router.del('chairMcpStatelessStreamInit', this.mcpConfig.getStatelessStreamPath(name), notHandler);
  }

  mcpStreamServerInit(name?: string): void {
    const mw = this.composeGlobalMiddleware(() => (this.app.middleware as any).teggCtxLifecycleMiddleware());
    const initHandler = async (ctx: Context) => {
      for (const hook of this.hooks) {
        await hook.preHandle?.(this.app.currentContext!);
      }
      const sessionId = ctx.req.headers['mcp-session-id'] as string | undefined;
      if (!sessionId) {
        const ct = contentType.parse(ctx.req.headers['content-type'] || 'application/json');

        let body;

        try {
          const rawBody = await getRawBody(ctx.req, {
            limit: '4mb',
            encoding: ct.parameters.charset ?? 'utf-8',
          });

          body = JSON.parse(rawBody);
        } catch (e) {
          ctx.status = 400;
          ctx.body = {
            jsonrpc: '2.0',
            error: {
              code: -32000,
              message: `Bad Request: expected JSON, ${String(e)}`,
            },
            id: null,
          };
          return;
        }

        if (isInitializeRequest(body)) {
          const eventStore = this.mcpConfig.getEventStore(name);
          const mcpServerHelper = this.mcpServerHelperMap[name ?? 'default']();
          for (const tool of this.registrations[name ?? 'default'].tools) {
            await mcpServerHelper.mcpToolRegister(tool.proto, tool.meta);
          }
          for (const resource of this.registrations[name ?? 'default'].resources) {
            await mcpServerHelper.mcpResourceRegister(resource.proto, resource.meta);
          }
          for (const prompt of this.registrations[name ?? 'default'].prompts) {
            await mcpServerHelper.mcpPromptRegister(prompt.proto, prompt.meta);
          }
          let streamSessionId: string | undefined;
          let finishInit: (() => void) | undefined;
          const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => this.mcpConfig.getSessionIdGenerator(name)(ctx),
            eventStore,
            onsessionclosed: async (sessionId) => {
              this.clearStreamMcpServer(sessionId, transport);
            },
            onsessioninitialized: async (sessionId) => {
              streamSessionId = sessionId;
              this.streamTransports[sessionId] = transport;
              this.streamServers[sessionId] = mcpServerHelper.server;
              this.streamServerNames[sessionId] = name;
              finishInit = this.beginStreamRequest(sessionId, transport);
              for (const hook of this.hooks) {
                await hook.onStreamSessionInitialized?.(
                  this.app.currentContext!,
                  transport,
                  mcpServerHelper.server,
                  this,
                  name,
                );
              }
              if (this.mcpConfig.getStreamPingEnabled(name)) {
                this.mcpServerPing(mcpServerHelper.server.server, sessionId, name);
              }
            },
          });

          await mcpServerHelper.server.connect(transport);

          const closeFunc = transport.onclose;
          transport.onclose = async () => {
            try {
              await Promise.resolve(closeFunc?.());
            } finally {
              const sessionId = transport.sessionId ?? streamSessionId;
              if (sessionId) {
                await this.closeStreamMcpServer(sessionId, mcpServerHelper.server, transport);
              }
              if (!ctx.res.destroyed) {
                ctx.res.destroy();
              }
            }
          };

          const onmessage = transport.onmessage;

          transport.onmessage = async (message: JSONRPCMessage, extra?: MessageExtraInfo) => {
            if (this.app.currentContext) {
              this.app.currentContext.mcpArg = message;
            }
            await Promise.resolve(onmessage?.(message, extra));
          };

          ctx.respond = false;
          try {
            await ctx.app.ctxStorage.run(ctx, async () => {
              await mw(ctx, async () => {
                await transport.handleRequest(ctx.req, ctx.res, body);
                await this.waitResponseClosed(ctx.res);
              });
            });
          } finally {
            finishInit?.();
          }
        } else {
          ctx.status = 400;
          ctx.body = {
            jsonrpc: '2.0',
            error: {
              code: -32000,
              message: 'Bad Request: No valid session ID provided',
            },
            id: null,
          };
          return;
        }
      } else {
        const transport = Object.hasOwn(this.streamTransports, sessionId)
          ? this.streamTransports[sessionId]
          : undefined;
        if (transport && this.streamServerNames[sessionId] === name) {
          const finishRequest = this.beginStreamRequest(sessionId, transport);
          ctx.respond = false;
          try {
            await ctx.app.ctxStorage.run(ctx, async () => {
              await mw(ctx, async () => {
                await transport.handleRequest(ctx.req, ctx.res);
                await this.waitResponseClosed(ctx.res);
              });
            });
          } finally {
            finishRequest();
          }
          return;
        }
        for (const hook of this.hooks) {
          const checked = await hook.checkAndRunProxy?.(ctx, MCPProtocols.STREAM, sessionId, name);
          if (checked) {
            return;
          }
        }
        ctx.status = 404;
        ctx.body = { jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null };
      }
    };
    this.router.all('chairMcpStreamInit', this.mcpConfig.getStreamPath(name), initHandler);
  }

  mcpServerInit(name?: string): void {
    const initHandler = async (ctx: Context) => {
      const transport = new InnerSSEServerTransport(this.mcpConfig.getSseMessagePath(name), ctx.res);
      transport.router = this;
      const id = transport.sessionId;
      const mcpServerHelper = this.mcpServerHelperMap[name ?? 'default']();
      for (const tool of this.registrations[name ?? 'default'].tools) {
        await mcpServerHelper.mcpToolRegister(tool.proto, tool.meta);
      }
      for (const resource of this.registrations[name ?? 'default'].resources) {
        await mcpServerHelper.mcpResourceRegister(resource.proto, resource.meta);
      }
      for (const prompt of this.registrations[name ?? 'default'].prompts) {
        await mcpServerHelper.mcpPromptRegister(prompt.proto, prompt.meta);
      }
      for (const hook of this.hooks) {
        await hook.preSSEInitHandle?.(this.app.currentContext!, transport, this);
      }
      // https://github.com/modelcontextprotocol/typescript-sdk/issues/270#issuecomment-2789526821
      const intervalId = setInterval(() => {
        if (this.sseConnections.has(id) && !ctx.res.writableEnded) {
          ctx.res.write(': keepalive\n\n');
        } else {
          clearInterval(intervalId);
          this.sseConnections.delete(id);
        }
      }, this.mcpConfig.getSseHeartTime(name));
      this.sseConnections.set(id, { res: ctx.res, intervalId });
      this.transports[id] = transport;
      ctx.set({
        'content-type': 'text/event-stream',
      });
      ctx.respond = false;
      try {
        await mcpServerHelper.server.connect(transport);
      } catch (error) {
        this.clearSseMcpServer(transport);
        await transport.close();
        throw error;
      }
      if (this.mcpConfig.getSsePingEnabled(name)) {
        this.mcpServerPing(mcpServerHelper.server.server, transport.sessionId, name);
      }
      return this.sseCtxStorageRun(ctx, transport, name);
    };
    this.router.get('chairMcpInit', this.mcpConfig.getSseInitPath(name), initHandler);
  }

  clearSseMcpServer(transport: SSEServerTransport): void {
    delete this.transports[transport.sessionId];
    if (transport.sessionId && this.pingIntervals[transport.sessionId]) {
      clearInterval(this.pingIntervals[transport.sessionId]);
      delete this.pingIntervals[transport.sessionId];
    }
    const pendingMap = this.sseTransportsRequestMap.get(transport);
    if (pendingMap) {
      for (const requestId of Object.keys(pendingMap)) {
        pendingMap[requestId].reject(new Error(`SSE session ${transport.sessionId} closed`));
      }
      this.sseTransportsRequestMap.delete(transport);
    }
    const connection = this.sseConnections.get(transport.sessionId);
    if (connection) {
      clearInterval(connection.intervalId);
      this.sseConnections.delete(transport.sessionId);
    }
  }

  async waitResponseClosed(res: ServerResponse): Promise<void> {
    if (res.writableEnded || res.destroyed) {
      return;
    }
    await new Promise<void>((resolve) => {
      const done = () => {
        res.off('finish', done);
        res.off('close', done);
        resolve();
      };
      res.once('finish', done);
      res.once('close', done);
    });
  }

  private clearStreamCleanupTimer(sessionId: string) {
    const timer = this.streamCleanupTimers[sessionId];
    if (timer) {
      clearTimeout(timer);
      delete this.streamCleanupTimers[sessionId];
    }
  }

  // A GET stream and several POST requests can share the same session. Only the
  // last completed response starts the idle clock, including on the proxy path.
  beginStreamRequest(sessionId: string, transport: StreamableHTTPServerTransport): () => void {
    this.clearStreamCleanupTimer(sessionId);
    this.activeStreamRequests.set(transport, (this.activeStreamRequests.get(transport) ?? 0) + 1);
    return () => {
      const count = this.activeStreamRequests.get(transport);
      if (!count) return;
      if (count > 1) {
        this.activeStreamRequests.set(transport, count - 1);
        return;
      }
      this.activeStreamRequests.delete(transport);
      if (this.streamTransports[sessionId] === transport) this.scheduleStreamMcpServerCleanup(sessionId);
    };
  }

  scheduleStreamMcpServerCleanup(sessionId: string | undefined, name?: string): void {
    if (
      !sessionId ||
      !this.streamTransports[sessionId] ||
      this.activeStreamRequests.has(this.streamTransports[sessionId])
    ) {
      return;
    }
    const timeout = this.mcpConfig.getStreamSessionIdleTimeout(name ?? this.streamServerNames[sessionId]);
    if (timeout <= 0) {
      return;
    }
    this.clearStreamCleanupTimer(sessionId);
    const transport = this.streamTransports[sessionId];
    const timer = setTimeout(() => {
      if (this.streamCleanupTimers[sessionId] !== timer || this.streamTransports[sessionId] !== transport) return;
      this.closeStreamMcpServer(sessionId, undefined, transport).catch((error) => {
        this.app.logger.error('[mcp] close idle stream session %s failed: %s', sessionId, String(error));
      });
    }, timeout);
    timer.unref?.();
    this.streamCleanupTimers[sessionId] = timer;
  }

  async closeStreamMcpServer(
    sessionId: string,
    server?: { close(): Promise<void> },
    transport?: StreamableHTTPServerTransport,
  ): Promise<void> {
    const targetTransport = transport ?? this.streamTransports[sessionId];
    if (!targetTransport) return;
    const closing = this.streamClosePromises.get(targetTransport);
    if (closing) return closing;

    // A custom generator can reuse the session ID while the old transport drains.
    const isOwner = this.streamTransports[sessionId] === targetTransport;
    const targetServer = server ?? (isOwner ? this.streamServers[sessionId] : undefined);
    this.clearStreamMcpServer(sessionId, targetTransport);
    const closePromise = Promise.resolve().then(async () => {
      try {
        await targetServer?.close();
      } catch (error) {
        this.app.logger.error('[mcp] close stream server %s failed: %s', sessionId, String(error));
      }

      try {
        await targetTransport.close();
      } catch (error) {
        this.app.logger.error('[mcp] close stream transport %s failed: %s', sessionId, String(error));
      }
    });

    this.streamClosePromises.set(targetTransport, closePromise);
    return closePromise;
  }

  clearStreamMcpServer(sessionId: string, transport?: StreamableHTTPServerTransport): void {
    if (transport && this.streamTransports[sessionId] !== transport) return;
    this.clearStreamCleanupTimer(sessionId);
    delete this.streamTransports[sessionId];
    delete this.streamServers[sessionId];
    delete this.streamServerNames[sessionId];
    if (this.pingIntervals[sessionId]) {
      clearInterval(this.pingIntervals[sessionId]);
      delete this.pingIntervals[sessionId];
    }
  }

  sseCtxStorageRun(ctx: Context, transport: InnerSSEServerTransport, name?: string): void {
    const mw = this.composeGlobalMiddleware(() => (this.app.middleware as any).teggCtxLifecycleMiddleware());
    const closeFunc = transport.onclose;
    transport.onclose = (...args) => {
      closeFunc?.(...args);
      this.clearSseMcpServer(transport);
    };
    transport.onerror = (error) => {
      this.app.logger.error('session %s error %o', transport.sessionId, error);
    };
    const messageFunc = transport.onmessage;
    this.sseTransportsRequestMap.set(transport, Object.create(null));
    transport.onmessage = async (message: JSONRPCMessage, extra?: MessageExtraInfo) => {
      // 这里需要 new 一个新的 ctx，否则 ContextProto 会未被初始化
      const socket = new Socket();
      const req = new IncomingMessage(socket);
      const res = new ServerResponse(req);
      req.method = 'POST';
      req.url = this.mcpConfig.getSseInitPath(name);
      req.headers = {
        ...ctx.req.headers,
        ...extra?.requestInfo?.headers,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      };
      const newCtx = this.app.createContext(req, res) as unknown as Context;
      try {
        await ctx.app.ctxStorage.run(newCtx, async () => {
          await mw(newCtx, async () => {
            for (const hook of this.hooks) {
              await hook.preHandle?.(newCtx);
            }
            if (!messageFunc) {
              return;
            }

            const map = this.sseTransportsRequestMap.get(transport);
            const requestId = isJSONRPCRequest(message) ? String(message.id) : undefined;
            let wait: Promise<null> | undefined;
            if (map && requestId !== undefined) {
              wait = new Promise<null>((resolve, reject) => {
                map[requestId] = { resolve, reject };
              });
            }

            try {
              await Promise.resolve(messageFunc(message, extra));
              if (wait) {
                await wait;
              }
            } finally {
              if (map && requestId !== undefined) {
                delete map[requestId];
              }
            }
          });
        });
      } catch (e) {
        this.app.logger.warn('[mcp/sse] onmessage error, session %s: %s', transport.sessionId, String(e));
      } finally {
        if (!res.destroyed) {
          res.destroy();
        }
        if (!req.destroyed) {
          req.destroy();
        }
        socket.destroy();
      }
    };
  }

  mcpServerRegister(name?: string): void {
    const mw = this.composeGlobalMiddleware(() => (this.app.middleware as any).teggCtxLifecycleMiddleware());
    const messageHander = async (ctx: Context) => {
      const sessionId = ctx.query.sessionId;

      if (Object.hasOwn(this.transports, sessionId)) {
        for (const hook of this.hooks) {
          await hook.preHandleInitHandle?.(this.app.currentContext!);
        }
        this.app.logger.info('message coming', sessionId);
        try {
          const ct = contentType.parse(ctx.req.headers['content-type'] ?? '');

          const rawBody = await getRawBody(ctx.req, {
            limit: '4mb',
            encoding: ct.parameters.charset ?? 'utf-8',
          });

          const body = JSON.parse(rawBody);
          ctx.mcpArg = body;
          await this.transports[sessionId].handlePostMessage(ctx.req, ctx.res, body);
        } catch (error) {
          this.app.logger.error('Error handling MCP message', error);
          if (!ctx.res.headersSent) {
            ctx.status = 500;
            ctx.body = {
              jsonrpc: '2.0',
              error: {
                code: -32603,
                message: `Internal error: ${String(error)}`,
              },
              id: null,
            };
          }
        }
        return;
      }
      for (const hook of this.hooks) {
        const checked = await hook.checkAndRunProxy?.(this.app.currentContext!, MCPProtocols.SSE, sessionId);
        if (checked) {
          return;
        }
        if (checked === false) {
          ctx.status = 400;
          ctx.body = {
            jsonrpc: '2.0',
            error: {
              code: -32602,
              message: 'Bad Request: Session not found',
            },
            id: null,
          };
          return;
        }
      }
    };
    this.router.post('chairMcpMessage', this.mcpConfig.getSseMessagePath(name), mw, messageHander);
  }

  getGlobalMiddleware(): void {
    // Build once. The named middleware factories come from `app.middlewares`,
    // which is only populated by `loadMiddleware`. Controller registration runs
    // during the tegg load-unit init (postCreate), before `loadMiddleware`, so
    // this is invoked lazily on the first request (see `composeGlobalMiddleware`)
    // instead of at registration time — otherwise registering a controller whose
    // `config.mcp.middleware` names a middleware throws `Middleware xxx not found`
    // at boot.
    if (this.globalMiddlewares) {
      return;
    }
    const middlewareNames = this.app.config.mcp.middleware || [];
    const middlewares: compose.Middleware<EggContext>[] = [];
    for (const name of middlewareNames) {
      const middlewareFactory = (this.app as unknown as any).middlewares[name];
      if (!middlewareFactory) {
        throw new TypeError(`Middleware ${name} not found`);
      }
      const options = (this.app.config as any)[name] || {};
      const mw = middlewareFactory(options, this.app);
      (mw as any)._name = name;
      middlewares.push(mw);
    }
    this.globalMiddlewares = compose(middlewares);
  }

  // Wrap a base middleware so that both the base middleware itself and the
  // configured global middlewares are resolved and composed on the first request
  // (when `app.middleware`/`app.middlewares` are ready), not at registration time.
  //
  // The base middleware factory must be passed as a thunk rather than an already
  // resolved middleware: `app.middleware.teggCtxLifecycleMiddleware` is loaded by
  // egg's `loadMiddleware`, which runs *after* controller registration (the tegg
  // load-unit init / postCreate). Calling it eagerly at registration time throws
  // `teggCtxLifecycleMiddleware is not a function`. Deferring the call to the
  // first request lets it bind once the middleware is loaded.
  composeGlobalMiddleware(mwFactory: () => compose.Middleware<EggContext>): compose.Middleware<EggContext> {
    // Resolve + compose once on the first request, then reuse the composed chain
    // (globalMiddlewares is static after it is built) to avoid re-composing per
    // request.
    let resolved = false;
    let composed: compose.Middleware<EggContext>;
    return async (ctx, next) => {
      if (!resolved) {
        const mw = mwFactory();
        this.getGlobalMiddleware();
        composed = (
          this.globalMiddlewares ? compose([mw, this.globalMiddlewares]) : mw
        ) as compose.Middleware<EggContext>;
        resolved = true;
      }
      return composed(ctx as any, next);
    };
  }

  mcpServerPing(server: Server, sessionId: string, name?: string): void {
    const duration = this.mcpConfig.getPingElapsed(name);
    const interval = this.mcpConfig.getPingInterval(name);

    const startTime = Date.now();
    const sseTransport = this.transports[sessionId];
    const streamTransport = this.streamTransports[sessionId];
    let errCount = 0;

    const timerId = setInterval(async () => {
      const elapsed = Date.now() - startTime;
      try {
        await server.ping();
      } catch (e) {
        errCount++;
        this.app.logger.warn('mcp server ping failed: %s, errCount: %s', e, errCount);
      }
      if ((duration && elapsed >= duration) || errCount > 10) {
        if (this.pingIntervals[sessionId] !== timerId) return;
        if (sseTransport && this.transports[sessionId] === sseTransport) {
          if (Object.keys(this.sseTransportsRequestMap.get(sseTransport) ?? {}).length > 0) return;
          this.clearSseMcpServer(sseTransport);
          await server.close();
        } else if (streamTransport && this.streamTransports[sessionId] === streamTransport) {
          if (this.activeStreamRequests.has(streamTransport)) return;
          await this.closeStreamMcpServer(sessionId, server, streamTransport);
        }
      }
    }, interval);

    clearInterval(this.pingIntervals[sessionId]);
    this.pingIntervals[sessionId] = timerId;
  }

  async close(): Promise<void> {
    const pending = Object.keys(this.streamTransports).map((id) => this.closeStreamMcpServer(id));
    for (const transport of Object.values(this.transports)) {
      this.clearSseMcpServer(transport);
      pending.push(transport.close());
    }
    await Promise.all(pending);
    this.hooks.length = 0;
  }
}
