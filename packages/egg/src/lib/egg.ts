import assert from 'node:assert';
import type { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import inspector from 'node:inspector';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { Cookies as ContextCookies } from '@eggjs/cookies';
import { EggCore, Router, ManifestStore } from '@eggjs/core';
import type { EggCoreOptions, Next, MiddlewareFunc as EggCoreMiddlewareFunc, ILifecycleBoot } from '@eggjs/core';
import { utils as eggUtils } from '@eggjs/core';
import { extend } from '@eggjs/extend2';
// @ts-expect-error no types for circular-json-for-egg
import CircularJSON from 'circular-json-for-egg';
// @ts-expect-error no types for 'cluster-client'
import createClusterClient, { close as closeClusterClient } from 'cluster-client';
import { EggContextLogger as ContextLogger, EggLoggers, EggLogger } from 'egg-logger';

import Context from '../app/extend/context.ts';
import Request from '../app/extend/request.ts';
import Response from '../app/extend/response.ts';
import type { Agent } from './agent.ts';
import type { Application } from './application.ts';
import { BaseContextClass } from './core/base_context_class.ts';
import { BaseHookClass } from './core/base_hook_class.ts';
import { ContextHttpClient } from './core/context_httpclient.ts';
import {
  HttpClient,
  type HttpClientRequestOptions,
  type HttpClientRequestURL,
  type HttpClientResponse,
  type HttpClientOptions,
} from './core/httpclient.ts';
import { createLoggers } from './core/logger.ts';
import { create as createMessenger, type IMessenger } from './core/messenger/index.ts';
import { convertObject, createTransparentProxy } from './core/utils.ts';
import type { EggApplicationLoader } from './loader/index.ts';
import type { EggAppConfig } from './types.ts';

export interface EggApplicationCoreOptions extends Omit<EggCoreOptions, 'baseDir'> {
  mode?: 'cluster' | 'single';
  clusterPort?: number;
  baseDir?: string;
}

export { Request, Response };

// export egg types
export type {
  ILifecycleBoot,
  // keep compatible with egg version 3.x
  ILifecycleBoot as IBoot,
  Next,
};
// keep compatible with egg version 3.x
export type EggContext = Context;
export type MiddlewareFunc<T extends Context = Context> = EggCoreMiddlewareFunc<T>;

// export egg classes
export { Context, Router };

/**
 * Based on koa's Application
 * @see https://github.com/eggjs/egg-core
 * @see https://github.com/eggjs/koa/blob/master/src/application.ts
 * @augments EggCore
 */
export class EggApplicationCore extends EggCore {
  declare ctxStorage: AsyncLocalStorage<Context>;

  /**
   * Get the current request context from AsyncLocalStorage.
   * This provides access to the context object for the current request lifecycle.
   * @returns {Context | undefined} The current request context, or undefined if not in a request scope.
   */
  get currentContext(): Context | undefined {
    return this.ctxStorage.getStore();
  }

  // export context base classes, let framework can impl sub class and over context extend easily.
  ContextCookies: typeof ContextCookies = ContextCookies;
  ContextLogger: typeof ContextLogger = ContextLogger;
  ContextHttpClient: typeof ContextHttpClient = ContextHttpClient;
  HttpClient: typeof HttpClient = HttpClient;
  // keep compatible with egg version 3.x
  HttpClientNext: typeof HttpClient = HttpClient;
  /**
   * Retrieve base context class
   * @member {BaseContextClass} BaseContextClass
   * @since 1.0.0
   */
  BaseContextClass: typeof BaseContextClass = BaseContextClass;

  /**
   * Retrieve base controller
   * @member {Controller} Controller
   * @since 1.0.0
   */
  Controller: typeof BaseContextClass = BaseContextClass;

  /**
   * Retrieve base service
   * @member {Service} Service
   * @since 1.0.0
   */
  Service: typeof BaseContextClass = BaseContextClass;

  /**
   * Retrieve base subscription
   * @member {Subscription} Subscription
   * @since 2.12.0
   */
  Subscription: typeof BaseContextClass = BaseContextClass;

  /**
   * Retrieve base context class
   * @member {BaseHookClass} BaseHookClass
   */
  BaseHookClass: typeof BaseHookClass = BaseHookClass;

  /**
   * Retrieve base boot
   * @member {Boot}
   * @alias BaseHookClass
   */
  Boot: typeof BaseHookClass = BaseHookClass;

  declare options: Required<EggApplicationCoreOptions>;

  #httpClient?: HttpClient;
  #loggers?: EggLoggers;
  #startTimeoutTimer?: ReturnType<typeof setTimeout>;
  #clusterClients: any[] = [];
  #snapshotDeserialized = false;
  #onUnhandledRejection!: (err: unknown) => void;
  #loadFinishedResolve!: () => void;
  #loadFinishedReject!: (err: unknown) => void;

  /**
   * Promise that resolves when the `load()` method has finished.
   * This is useful for callers that need to ensure config and metadata
   * are fully loaded before proceeding.
   */
  readonly loadFinished: Promise<void>;

  readonly messenger: IMessenger;
  agent?: Agent;
  application?: Application;
  declare loader: EggApplicationLoader;

  /**
   * @class
   * @param {Object} options
   *  - {Object} [type] - type of instance, Agent and Application both extend koa, type can determine what it is.
   *  - {String} [baseDir] - app root dir, default is `process.cwd()`
   *  - {Object} [plugins] - custom plugin config, use it in unittest
   *  - {String} [mode] - process mode, can be cluster / single, default is `cluster`
   */
  constructor(options?: EggApplicationCoreOptions) {
    options = {
      mode: 'cluster',
      type: 'application',
      baseDir: process.cwd(),
      ...options,
    };
    super(options);

    this.loadFinished = new Promise<void>((resolve, reject) => {
      this.#loadFinishedResolve = resolve;
      this.#loadFinishedReject = reject;
    });

    /**
     * messenger instance
     * @member {Messenger}
     * @since 1.0.0
     */
    this.messenger = createMessenger(this);

    // trigger `serverDidReady` hook when all the app workers
    // and agent worker are ready
    this.messenger.once('egg-ready', () => {
      void this.lifecycle.triggerServerDidReady();
    });

    // Register snapshot lifecycle hooks for non-serializable resources:
    // - Messenger: holds process listeners (IPC) that cannot survive serialization
    // - Loggers: hold file descriptors
    // - unhandledRejection handler: process-level listener
    // All are cleaned up during serialize and restored during deserialize,
    // avoiding scattered `if (snapshot)` guards throughout the codebase.
    this.lifecycle.addBootHook({
      snapshotWillSerialize: () => this.snapshotWillSerialize(),
      snapshotDidDeserialize: () => this.snapshotDidDeserialize(),
    });

    this.lifecycle.registerBeforeStart(async () => {
      try {
        await this.load();
        this.#loadFinishedResolve();
      } catch (err) {
        this.#loadFinishedReject(err);
        throw err;
      }
    }, 'load files');
  }

  /**
   * @deprecated please use `options` property instead
   */
  get _options(): Required<EggApplicationCoreOptions> {
    return this.options;
  }

  protected async loadConfig(): Promise<void> {
    await this.loader.loadConfig();
  }

  protected async load(): Promise<void> {
    await this.loadConfig();
    // In snapshot mode, skip runtime-only setup (dump, timeout timer).
    // These will run after snapshot restore when the full lifecycle resumes.
    if (!this.options.snapshot) {
      // dump config after ready, ensure all the modifications during start will be recorded
      // make sure dumpConfig is the last ready callback
      this.ready(() =>
        process.nextTick(() => {
          const dumpStartTime = Date.now();
          this.dumpConfig();
          this.dumpTiming();
          this.dumpManifest();
          ManifestStore.flushCompileCache();
          this.coreLogger.info('[egg] dump config after ready, %sms', Date.now() - dumpStartTime);
        }),
      );
      this.#setupTimeoutTimer();
    }

    this.console.info('[egg] App root: %s', this.baseDir);
    this.console.info('[egg] All *.log files save on %j', this.config.logger.dir);
    assert(this.config.logger.dir, 'logger.dir is required');
    this.console.info('[egg] Loaded enabled plugin %j', this.loader.orderPlugins);

    // Listen the error that promise had not catch, then log it in common-error
    this.#onUnhandledRejection = this._unhandledRejectionHandler.bind(this);
    this._unhandledRejectionHandler = this.#onUnhandledRejection;
    process.on('unhandledRejection', this.#onUnhandledRejection);

    // register close function
    const registered = this.lifecycle.registerBeforeClose(async () => {
      // close all cluster clients
      for (const clusterClient of this.#clusterClients) {
        await closeClusterClient(clusterClient);
      }
      this.#clusterClients = [];

      // single process mode will close agent before app close
      if (this.type === 'application' && this.options.mode === 'single') {
        await this.agent?.close();
      }

      ManifestStore.flushCompileCache();
      for (const logger of this.loggers.values()) {
        logger.close();
      }
      this.messenger.close();
      process.removeListener('unhandledRejection', this.#onUnhandledRejection);
    });

    // Teardown may race ahead of this in-flight load (common on slow/Windows CI
    // under vitest `isolate: false`). When close() is already running/finished,
    // registerBeforeClose() refuses the hook above (returns false) — it would
    // never fire. Clean up the resources this load already created so their
    // process-level listeners (unhandledRejection, messenger IPC) and file
    // descriptors (loggers) do not leak across files, then stop: there is
    // nothing left to load for a torn-down app.
    if (!registered) {
      this.#clearStartTimeoutTimer();
      process.removeListener('unhandledRejection', this.#onUnhandledRejection);
      this.messenger.close();
      if (this.#loggers) {
        for (const logger of this.#loggers.values()) {
          logger.close();
        }
      }
      return;
    }

    await this.loader.load();
  }

  /**
   * Usage: new ApiClient({ cluster: app.cluster })
   */
  get cluster(): (clientClass: unknown, options?: object) => any {
    return this.clusterWrapper.bind(this);
  }

  /**
   * Wrap the Client with Leader/Follower Pattern
   *
   * @description almost the same as Agent.cluster API, the only different is that this method create Follower.
   *
   * @see https://github.com/node-modules/cluster-client
   * @param {Function} clientClass - client class function
   * @param {Object} [options]
   *   - {Boolean} [autoGenerate] - whether generate delegate rule automatically, default is true
   *   - {Function} [formatKey] - a method to transform the subscription info into a string，default is JSON.stringify
   *   - {Object} [transcode|JSON.stringify/parse]
   *     - {Function} encode - custom serialize method
   *     - {Function} decode - custom deserialize method
   *   - {Boolean} [isBroadcast] - whether broadcast subscription result to all followers or just one, default is true
   *   - {Number} [responseTimeout] - response timeout, default is 3 seconds
   *   - {Number} [maxWaitTime|30000] - leader startup max time, default is 30 seconds
   * @return {ClientWrapper} wrapper
   */
  clusterWrapper(clientClass: unknown, options?: object): any {
    if (this.options.snapshot && !this.#snapshotDeserialized) {
      throw new Error(
        '[egg] clusterWrapper() cannot create runtime clients while building a startup snapshot; ' +
          'move the initialization to configDidLoad() or a later lifecycle hook',
      );
    }
    const clientClassOptions = {
      ...this.config.clusterClient,
      ...options,
      singleMode: this.options.mode === 'single',
      // cluster need a port that can't conflict on the environment
      port: this.options.clusterPort,
      // agent worker is leader, app workers are follower
      isLeader: this.type === 'agent',
      logger: this.coreLogger,
      // debug mode does not check heartbeat
      isCheckHeartbeat: this.config.env === 'prod' ? true : inspector.url() === undefined,
    };
    const client = createClusterClient(clientClass, clientClassOptions);
    this.#patchClusterClient(client);
    return client;
  }

  /**
   * print the information when console.log(app)
   * @return {Object} inspected app.
   * @since 1.0.0
   * @example
   * ```js
   * console.log(app);
   * =>
   * {
   *   name: 'mock-app',
   *   env: 'test',
   *   subdomainOffset: 2,
   *   config: '<egg config>',
   *   controller: '<egg controller>',
   *   service: '<egg service>',
   *   middlewares: '<egg middlewares>',
   *   urllib: '<egg urllib>',
   *   loggers: '<egg loggers>'
   * }
   * ```
   */
  inspect(): any {
    const res = {
      env: this.config.env,
    };

    function delegate(res: any, app: any, keys: string[]) {
      for (const key of keys) {
        if (app[key]) {
          res[key] = app[key];
        }
      }
    }

    function abbr(res: any, app: any, keys: string[]) {
      for (const key of keys) {
        if (app[key]) {
          res[key] = `<egg ${key}>`;
        }
      }
    }

    delegate(res, this, ['name', 'baseDir', 'subdomainOffset']);

    abbr(res, this, ['config', 'controller', 'httpclient', 'loggers', 'middlewares', 'router', 'serviceClasses']);

    return res;
  }

  toJSON(): any {
    return this.inspect();
  }

  /**
   * http request helper base on {@link httpclient}, it will auto save httpclient log.
   * Keep the same api with `httpclient.request(url, args)`.
   *
   * See https://github.com/node-modules/urllib#api-doc for more details.
   *
   * @param {String} url request url address.
   * @param {Object} options
   * - method {String} - Request method, defaults to GET. Could be GET, POST, DELETE or PUT. Alias 'type'.
   * - data {Object} - Data to be sent. Will be stringify automatically.
   * - dataType {String} - String - Type of response data. Could be `text` or `json`.
   *   If it's `text`, the callback data would be a String.
   *   If it's `json`, the data of callback would be a parsed JSON Object.
   *   Default callback data would be a Buffer.
   * - headers {Object} - Request headers.
   * - timeout {Number} - Request timeout in milliseconds. Defaults to exports.TIMEOUT.
   *   Include remote server connecting timeout and response timeout.
   *   When timeout happen, will return ConnectionTimeout or ResponseTimeout.
   * - auth {String} - `username:password` used in HTTP Basic Authorization.
   * - followRedirect {Boolean} - follow HTTP 3xx responses as redirects. defaults to false.
   * - gzip {Boolean} - let you get the res object when request connected, default false. alias customResponse
   * - nestedQuerystring {Boolean} - urllib default use querystring to stringify form data which don't
   *   support nested object, will use qs instead of querystring to support nested object by set this option to true.
   * - more options see https://github.com/node-modules/urllib
   * @return {Object}
   * - status {Number} - HTTP response status
   * - headers {Object} - HTTP response headers
   * - res {Object} - HTTP response meta
   * - data {Object} - HTTP response body
   *
   * @example
   * ```js
   * const result = await app.curl('http://example.com/foo.json', {
   *   method: 'GET',
   *   dataType: 'json',
   * });
   * console.log(result.status, result.headers, result.data);
   * ```
   */
  async curl<T = any>(url: HttpClientRequestURL, options?: HttpClientRequestOptions): Promise<HttpClientResponse<T>> {
    return await this.httpClient.request<T>(url, options);
  }

  /**
   * Create a new HttpClient instance with custom options
   * @param {Object} [options] HttpClient init options
   */
  createHttpClient(options?: HttpClientOptions): HttpClient {
    return new this.HttpClient(this, options);
  }

  /**
   * HttpClient instance
   *
   * Returns a transparent proxy that defers actual HttpClient construction
   * until a method/property is first accessed. This allows plugins to modify
   * `config.httpclient.lookup` or other options during lifecycle hooks
   * (e.g. `configWillLoad`, `didLoad`) even after `app.httpClient` is
   * first referenced.
   *
   * @see https://github.com/node-modules/urllib
   * @member {HttpClient}
   */
  get httpClient(): HttpClient {
    if (!this.#httpClient) {
      this.#httpClient = createTransparentProxy<HttpClient>({
        createReal: () => this.createHttpClient(),
      });
    }
    return this.#httpClient;
  }

  /**
   * @deprecated please use httpClient instead
   * @alias httpClient
   * @member {HttpClient}
   */
  get httpclient(): HttpClient {
    return this.httpClient;
  }

  /**
   * All loggers contain logger, coreLogger and customLogger
   * @member {Object}
   * @since 1.0.0
   */
  get loggers(): EggLoggers {
    if (!this.#loggers) {
      this.#loggers = createLoggers(this);
    }
    return this.#loggers;
  }

  /**
   * Get logger by name, it's equal to app.loggers['name'],
   * but you can extend it with your own logical.
   * @param {String} name - logger name
   * @return {Logger} logger
   */
  getLogger(name: string): EggLogger {
    return this.loggers[name] || null;
  }

  /**
   * application logger, log file is `$HOME/logs/{appname}/{appname}-web`
   * @member {Logger}
   * @since 1.0.0
   */
  get logger(): EggLogger {
    return this.getLogger('logger');
  }

  /**
   * core logger for framework and plugins, log file is `$HOME/logs/{appname}/egg-web`
   * @member {Logger}
   * @since 1.0.0
   */
  get coreLogger(): EggLogger {
    return this.getLogger('coreLogger');
  }

  _unhandledRejectionHandler(err: any): void {
    this.coreLogger.error('[egg:unhandledRejection] %s', (err && err.message) || err);
    if (!(err instanceof Error)) {
      const newError = new Error(String(err));
      // err maybe an object, try to copy the name, message and stack to the new error instance
      if (err) {
        if (err.name) newError.name = err.name;
        if (err.message) newError.message = err.message;
        if (err.stack) newError.stack = err.stack;
      }
      err = newError;
    }
    if (err.name === 'Error') {
      err.name = 'unhandledRejectionError';
    }
    this.coreLogger.error(err);
  }

  /**
   * Clean up non-serializable resources before V8 heap serialization.
   * Closes messenger (IPC listeners), logger streams and flush timers
   * (file descriptors), and removes the process-level unhandledRejection
   * listener.
   *
   * The `EggLoggers` instance is intentionally kept (not discarded): plugins
   * such as `@eggjs/schedule` capture individual logger references during the
   * load phase, before serialization. Replacing them with a fresh `EggLoggers`
   * on restore would leave those captured references pointing at closed
   * streams (`... log stream had been closed`). Instead, `snapshotDidDeserialize`
   * reopens these same logger objects in place.
   */
  protected snapshotWillSerialize(): void {
    this.messenger.close();
    if (this.#loggers) {
      for (const logger of this.#loggers.values()) {
        // close() releases the file descriptor and, for buffered transports,
        // clears the flush interval. The objects themselves stay reachable.
        logger.close();
      }
    }
    process.removeListener('unhandledRejection', this.#onUnhandledRejection);
  }

  /**
   * Restore non-serializable resources after V8 heap deserialization.
   * Recreates messenger, re-registers the egg-ready listener, reopens the
   * logger streams closed during serialize, and re-attaches the process-level
   * unhandledRejection listener.
   */
  protected snapshotDidDeserialize(): void {
    this.#snapshotDeserialized = true;
    (this as { messenger: IMessenger }).messenger = createMessenger(this);
    this.messenger.once('egg-ready', () => {
      void this.lifecycle.triggerServerDidReady();
    });
    this.#reopenLoggers();
    process.on('unhandledRejection', this.#onUnhandledRejection);
  }

  /**
   * Reopen logger resources that `snapshotWillSerialize` released.
   *
   * `transport.reload()` reopens each `FileTransport` stream on the existing
   * logger objects (so references captured before the snapshot keep working).
   * `FileBufferTransport`, however, clears its flush interval in `close()` and
   * does not restart it in `reload()`, so buffered logs would never flush after
   * restore. Restart that interval explicitly to keep the willSerialize /
   * didDeserialize resource pairing complete.
   */
  #reopenLoggers(): void {
    if (!this.#loggers) return;
    for (const logger of this.#loggers.values()) {
      for (const transport of logger.values()) {
        // No-op for ConsoleTransport; reopens the stream for file transports.
        transport.reload();
        const bufferTransport = transport as unknown as {
          _timer?: NodeJS.Timeout | null;
          _createInterval?: () => NodeJS.Timeout;
        };
        if (typeof bufferTransport._createInterval === 'function' && !bufferTransport._timer) {
          bufferTransport._timer = bufferTransport._createInterval();
        }
      }
    }
  }

  /**
   * dump out the config and meta object
   * @private
   */
  dumpConfigToObject(): { config: any; meta: any } {
    let ignoreList: (string | RegExp)[];
    try {
      // support array and set
      ignoreList = Array.from(this.config.dump.ignore);
    } catch {
      ignoreList = [];
    }
    const config = extend(
      true,
      {},
      {
        config: this.config,
        plugins: this.loader.allPlugins,
        appInfo: this.loader.appInfo,
      },
    );
    convertObject(config, ignoreList);
    return {
      config,
      meta: this.loader.configMeta,
    };
  }

  /**
   * save app.config to `run/${type}_config.json`
   * @private
   */
  dumpConfig(): void {
    const rundir = this.config.rundir;
    try {
      if (!fs.existsSync(rundir)) {
        fs.mkdirSync(rundir);
      }

      // get dumped object
      const { config, meta } = this.dumpConfigToObject();

      // dump config
      const dumpFile = path.join(rundir, `${this.type}_config.json`);
      fs.writeFileSync(dumpFile, CircularJSON.stringify(config, null, 2));

      // dump config meta
      const dumpMetaFile = path.join(rundir, `${this.type}_config_meta.json`);
      fs.writeFileSync(dumpMetaFile, CircularJSON.stringify(meta, null, 2));
    } catch (err: any) {
      this.coreLogger.warn(`[egg] dumpConfig error: ${err.message}`);
    }
  }

  dumpTiming(): void {
    try {
      const items = this.timing.toJSON();
      const rundir = this.config.rundir;
      const dumpFile = path.join(rundir, `${this.type}_timing_${process.pid}.json`);
      fs.writeFileSync(dumpFile, CircularJSON.stringify(items, null, 2));
      this.coreLogger.info(this.timing.toString());
      // only disable, not clear bootstrap timing data.
      this.timing.disable();
      // show duration >= ${slowBootActionMinDuration}ms action to warning log
      for (const item of items) {
        // ignore #0 name: Process Start
        if (item.index > 0 && item.duration && item.duration >= this.config.dump.timing.slowBootActionMinDuration) {
          this.coreLogger.warn(
            '[egg][dumpTiming][slow-boot-action] #%d %dms, name: %s',
            item.index,
            item.duration,
            item.name,
          );
        }
      }
    } catch (err: any) {
      this.coreLogger.warn(`[egg] dumpTiming error: ${err.message}`);
    }
  }

  /**
   * Generate and save startup manifest for faster subsequent startups.
   * Only generates when no valid manifest was loaded (avoids overwriting during manifest-accelerated starts).
   */
  dumpManifest(): void {
    try {
      // Skip in local env (manifest is not loaded there unless EGG_MANIFEST=true)
      if (this.loader.serverEnv === 'local' && process.env.EGG_MANIFEST !== 'true') {
        return;
      }
      // Skip if we loaded from a valid manifest (generatedAt is truthy)
      if (this.loader.manifest.data.generatedAt) {
        return;
      }
      const manifest = this.loader.generateManifest();
      ManifestStore.enableCompileCache(this.baseDir);
      ManifestStore.write(this.baseDir, manifest).catch((err: Error) => {
        this.coreLogger.warn('[egg] dumpManifest write error: %s', err.message);
      });
    } catch (err: any) {
      this.coreLogger.warn('[egg] dumpManifest error: %s', err.message);
    }
  }

  protected override customEggPaths(): string[] {
    const bundleStore = ManifestStore.getBundleStore();
    // Only rebase when the active bundle store belongs to *this* app. A global
    // bundle store (shared via globalThis across @eggjs/core copies) may have
    // been registered for a different app; mirror `ManifestStore.load()`'s
    // `bundleStore.baseDir === baseDir` gate so an unrelated store never
    // redirects this app's framework paths.
    if (bundleStore && path.resolve(bundleStore.baseDir) === path.resolve(this.baseDir)) {
      // In bundle mode `import.meta.dirname` is rewritten by the bundler to the
      // bundle output directory, not the egg package directory, so it can no
      // longer locate the framework `config/*` files. Rebase the framework dir
      // under the output baseDir (`<output>/node_modules/egg/dist`) so the
      // manifest-backed loader fs (keyed relative to the output baseDir)
      // resolves the bundled framework config files.
      const bundledFrameworkDir = path.join(bundleStore.baseDir, 'node_modules', 'egg', 'dist');
      // Use the rebased framework dir when EITHER:
      //  - egg is physically copied next to the bundle output (a deploy that ran
      //    `npm ci` into the output dir), OR
      //  - `import.meta.dirname` was actually rewritten by the bundler to the bundle
      //    output dir (it resolves to `bundleStore.baseDir` instead of the real egg
      //    package dir). In a real bundle the framework files are inlined and served
      //    by the manifest-backed loaderFS (keyed `node_modules/egg/dist/...`), so
      //    they need not exist on disk — `path.dirname(import.meta.dirname)` would
      //    otherwise point at the app's parent dir and the built-in framework plugins
      //    (security, session, view, …) would never load.
      // Integration tests that inject a manifest-backed loaderFS while running from
      // source keep a non-rewritten `import.meta.dirname` (the real egg dir), so they
      // fall through to the import.meta.dirname branch below unchanged.
      const importMetaRewritten =
        !!import.meta.dirname && path.resolve(import.meta.dirname) === path.resolve(bundleStore.baseDir);
      if (fs.existsSync(bundledFrameworkDir) || importMetaRewritten) {
        return [bundledFrameworkDir, ...super.customEggPaths()];
      }
    }
    return [path.dirname(import.meta.dirname), ...super.customEggPaths()];
  }

  #clearStartTimeoutTimer(): void {
    if (this.#startTimeoutTimer) {
      clearTimeout(this.#startTimeoutTimer);
      this.#startTimeoutTimer = undefined;
    }
  }

  #setupTimeoutTimer(): void {
    this.#startTimeoutTimer = setTimeout(() => {
      this.coreLogger.error(this.timing.toString());
      this.coreLogger.error(`${this.type} still doesn't ready after ${this.config.workerStartTimeout} ms.`);
      // log unfinished
      const items = this.timing.toJSON();
      for (const item of items) {
        if (item.end) continue;
        this.coreLogger.error(`unfinished timing item: ${CircularJSON.stringify(item)}`);
      }
      this.coreLogger.error(
        '[egg][setupTimeoutTimer] check run/%s_timing_%s.json for more details.',
        this.type,
        process.pid,
      );
      this.emit('startTimeout');
      this.dumpConfig();
      this.dumpTiming();
    }, this.config.workerStartTimeout);
    this.ready(() => this.#clearStartTimeoutTimer());
  }

  get config() {
    return super.config as EggAppConfig;
  }

  /**
   * app.env delegate app.config.env
   * @deprecated
   */
  get env(): string {
    this.deprecate('please use app.config.env instead');
    return this.config.env;
  }
  /* eslint no-empty-function: off */
  set env(_: any) {}

  /**
   * app.proxy delegate app.config.proxy
   * @deprecated
   */
  get proxy(): boolean {
    // this.deprecate('please use app.config.proxy instead');
    return this.config.proxy;
  }
  /* eslint no-empty-function: off */
  set proxy(_: any) {}

  #patchClusterClient(client: any): void {
    const rawCreate = client.create;
    client.create = (...args: any): any => {
      const realClient = rawCreate.apply(client, args);
      this.#clusterClients.push(realClient);
      return realClient;
    };
  }

  /**
   * Create an anonymous context, the context isn't request level, so the request is mocked.
   * then you can use context level API like `ctx.service`
   * @member {String} EggApplication#createAnonymousContext
   * @param {Request} [req] - if you want to mock request like querystring, you can pass an object to this function.
   * @return {Context} context
   */
  createAnonymousContext(req?: any): EggContext {
    const request: any = {
      headers: {
        host: '127.0.0.1',
        'x-forwarded-for': '127.0.0.1',
      },
      query: {},
      querystring: '',
      host: '127.0.0.1',
      hostname: '127.0.0.1',
      protocol: 'http',
      secure: 'false',
      method: 'GET',
      url: '/',
      path: '/',
      socket: {
        remoteAddress: '127.0.0.1',
        remotePort: 7001,
      },
    };
    if (req) {
      for (const key in req) {
        if (key === 'headers' || key === 'query' || key === 'socket') {
          Object.assign(request[key], req[key]);
        } else {
          request[key] = req[key];
        }
      }
    }
    const response = new http.ServerResponse(request);
    return this.createContext(request, response);
  }

  /**
   * Run async function in the anonymous context scope
   * @see Context#runInAnonymousContextScope
   * @param {Function} scope - the first args is an anonymous ctx, scope should be async function
   * @param {Request} [req] - if you want to mock request like querystring, you can pass an object to this function.
   */
  async runInAnonymousContextScope<T = void>(scope: (ctx: Context) => Promise<T>, req?: unknown): Promise<T> {
    const ctx = this.createAnonymousContext(req);
    if (!scope.name) {
      Reflect.set(scope, '_name', eggUtils.getCalleeFromStack(true));
    }
    return await this.ctxStorage.run(ctx, async () => {
      return await scope(ctx);
    });
  }

  /**
   * Create egg context
   * @function EggApplication#createContext
   * @param  {Req} req - node native Request object
   * @param  {Res} res - node native Response object
   * @return {Context} context object
   */
  createContext(req: IncomingMessage, res: ServerResponse): Context {
    const context = Object.create(this.context) as Context;
    const request = (context.request = Object.create(this.request));
    const response = (context.response = Object.create(this.response));
    context.app = request.app = response.app = this as any;
    context.req = request.req = response.req = req;
    context.res = request.res = response.res = res;
    request.ctx = response.ctx = context;
    request.response = response;
    response.request = request;
    context.onerror = context.onerror.bind(context);
    context.originalUrl = request.originalUrl = req.url as string;
    context.starttime = Date.now();
    context.performanceStarttime = performance.now();
    return context;
  }
}
