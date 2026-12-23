import path from 'node:path';

import type { ControllerMetadata, EggPrototypeName, MiddlewareFunc } from '@eggjs/tegg-types';
import { ControllerType } from '@eggjs/tegg-types';

import { WebSocketMethodMeta } from './WebSocketMethodMeta.ts';

export class WebSocketControllerMeta implements ControllerMetadata {
  readonly protoName: EggPrototypeName;
  readonly controllerName: string;
  readonly className: string;
  public readonly type: typeof ControllerType.WEBSOCKET = ControllerType.WEBSOCKET;
  public readonly path?: string;
  public readonly middlewares: readonly MiddlewareFunc[];
  public readonly methods: readonly WebSocketMethodMeta[];
  public readonly hosts?: string[];
  public readonly timeout?: number;

  constructor(
    className: string,
    protoName: EggPrototypeName,
    controllerName: string,
    path: string | undefined,
    middlewares: MiddlewareFunc[],
    methods: WebSocketMethodMeta[],
    hosts: string[] | undefined,
    timeout?: number,
  ) {
    this.protoName = protoName;
    this.controllerName = controllerName;
    this.className = className;
    this.path = path;
    this.middlewares = middlewares;
    this.methods = methods;
    this.hosts = hosts;
    this.timeout = timeout;
  }

  getMethodRealPath(method: WebSocketMethodMeta): string {
    if (this.path) {
      return path.posix.join(this.path, method.path);
    }
    return method.path;
  }

  getMethodHosts(method: WebSocketMethodMeta): string[] | undefined {
    if (this.hosts) {
      return this.hosts;
    }
    return method.hosts;
  }

  getMethodName(method: WebSocketMethodMeta): string {
    return `WEBSOCKET ${this.controllerName}.${method.name}`;
  }

  getMethodMiddlewares(method: WebSocketMethodMeta): MiddlewareFunc[] {
    if (this.middlewares.length) {
      return [...this.middlewares, ...method.middlewares];
    }
    return [...method.middlewares];
  }

  getMethodTimeout(method: WebSocketMethodMeta): number | undefined {
    return method.timeout ?? this.timeout;
  }
}
