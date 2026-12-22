import assert from 'node:assert';

import { WebSocketParamType } from '@eggjs/tegg-types';
import type { MethodMeta, MiddlewareFunc } from '@eggjs/tegg-types';
import pathToRegexp from 'path-to-regexp';

export abstract class WebSocketParamMeta {
  type: WebSocketParamType;

  abstract validate(webSocketPath: string): void;
}

export class WebSocketPathParamMeta extends WebSocketParamMeta {
  type: typeof WebSocketParamType.PARAM = WebSocketParamType.PARAM;
  name: string;

  constructor(name: string) {
    super();
    this.name = name;
  }

  validate(webSocketPath: string): void {
    const names: pathToRegexp.Key[] = [];
    pathToRegexp(webSocketPath, names);
    if (!names.some((name) => String(name.name) === this.name)) {
      throw new Error(`can not find param ${this.name} in path ${webSocketPath}`);
    }
  }
}

export class WebSocketQueryParamMeta extends WebSocketParamMeta {
  type: typeof WebSocketParamType.QUERY = WebSocketParamType.QUERY;
  name: string;

  constructor(name: string) {
    super();
    this.name = name;
  }

  validate(): void {
    return;
  }
}

export class WebSocketQueriesParamMeta extends WebSocketParamMeta {
  type: typeof WebSocketParamType.QUERIES = WebSocketParamType.QUERIES;
  name: string;

  constructor(name: string) {
    super();
    this.name = name;
  }

  validate(): void {
    return;
  }
}

export class WebSocketHeadersParamMeta extends WebSocketParamMeta {
  type: typeof WebSocketParamType.HEADERS = WebSocketParamType.HEADERS;

  validate(): void {
    return;
  }
}

export class WebSocketRequestParamMeta extends WebSocketParamMeta {
  type: typeof WebSocketParamType.REQUEST = WebSocketParamType.REQUEST;

  validate(): void {
    return;
  }
}

export class WebSocketSocketParamMeta extends WebSocketParamMeta {
  type: typeof WebSocketParamType.SOCKET = WebSocketParamType.SOCKET;

  validate(): void {
    return;
  }
}

export class WebSocketStreamParamMeta extends WebSocketParamMeta {
  type: typeof WebSocketParamType.STREAM = WebSocketParamType.STREAM;

  validate(): void {
    return;
  }
}

export class WebSocketDataParamMeta extends WebSocketParamMeta {
  type: typeof WebSocketParamType.DATA = WebSocketParamType.DATA;

  validate(): void {
    return;
  }
}

export class WebSocketCloseParamMeta extends WebSocketParamMeta {
  type: typeof WebSocketParamType.CLOSE = WebSocketParamType.CLOSE;

  validate(): void {
    return;
  }
}

export class WebSocketErrorParamMeta extends WebSocketParamMeta {
  type: typeof WebSocketParamType.ERROR = WebSocketParamType.ERROR;

  validate(): void {
    return;
  }
}

export class WebSocketCloseCodeParamMeta extends WebSocketParamMeta {
  type: typeof WebSocketParamType.CLOSE_CODE = WebSocketParamType.CLOSE_CODE;

  validate(): void {
    return;
  }
}

export class WebSocketCloseReasonParamMeta extends WebSocketParamMeta {
  type: typeof WebSocketParamType.CLOSE_REASON = WebSocketParamType.CLOSE_REASON;

  validate(): void {
    return;
  }
}

export class WebSocketMethodMeta implements MethodMeta {
  public readonly name: string;
  public readonly path: string;
  public readonly middlewares: readonly MiddlewareFunc[];
  public readonly contextParamIndex: number | undefined;
  public readonly paramMap: Map<number, WebSocketParamMeta>;
  public readonly priority: number;
  public readonly hosts: string[] | undefined;
  public readonly timeout: number | undefined;

  constructor(
    name: string,
    path: string,
    middlewares: MiddlewareFunc[],
    contextParamIndex: number | undefined,
    paramMap: Map<number, WebSocketParamMeta>,
    priority: number,
    hosts: string[] | undefined,
    timeout?: number,
  ) {
    this.name = name;
    this.path = path;
    this.middlewares = middlewares;
    this.contextParamIndex = contextParamIndex;
    this.paramMap = paramMap;
    this.priority = priority;
    this.hosts = hosts;
    this.timeout = timeout;
  }
}

export class WebSocketParamMetaUtil {
  static createParam(type: WebSocketParamType, name?: string): WebSocketParamMeta {
    switch (type) {
      case WebSocketParamType.PARAM: {
        assert(name, 'websocket path param must has name');
        return new WebSocketPathParamMeta(name!);
      }
      case WebSocketParamType.QUERY: {
        assert(name, 'websocket query param must has name');
        return new WebSocketQueryParamMeta(name!);
      }
      case WebSocketParamType.QUERIES: {
        assert(name, 'websocket queries param must has name');
        return new WebSocketQueriesParamMeta(name!);
      }
      case WebSocketParamType.HEADERS: {
        return new WebSocketHeadersParamMeta();
      }
      case WebSocketParamType.REQUEST: {
        return new WebSocketRequestParamMeta();
      }
      case WebSocketParamType.SOCKET: {
        return new WebSocketSocketParamMeta();
      }
      case WebSocketParamType.STREAM: {
        return new WebSocketStreamParamMeta();
      }
      case WebSocketParamType.DATA: {
        return new WebSocketDataParamMeta();
      }
      case WebSocketParamType.CLOSE: {
        return new WebSocketCloseParamMeta();
      }
      case WebSocketParamType.ERROR: {
        return new WebSocketErrorParamMeta();
      }
      case WebSocketParamType.CLOSE_CODE: {
        return new WebSocketCloseCodeParamMeta();
      }
      case WebSocketParamType.CLOSE_REASON: {
        return new WebSocketCloseReasonParamMeta();
      }
      default:
        assert.fail('never arrive');
    }
  }
}
