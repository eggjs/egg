export type { IncomingHttpHeaders } from 'node:http';

import type { Context, Next, MiddlewareFunc } from 'egg';

import type { AdviceContext } from '../../aop/Advice.ts';

export type EggContext = Context;
export type { Next, MiddlewareFunc };

/** Advice context supplied when an Advice is executed through @Middleware. */
export interface ControllerAdviceContext<TContext = unknown> extends AdviceContext {
  readonly controllerContext: TContext;
}

export const ControllerType = {
  HTTP: 'HTTP',
  WEBSOCKET: 'WEBSOCKET',
  WEBSOCKET_FETCH: 'WEBSOCKET_FETCH',
  SOFA_RPC: 'SOFA_RPC',
  SOFA_RPC_STREAM: 'SOFA_RPC_STREAM',
  MGW_RPC: 'MGW_RPC',
  MGW_RPC_STREAM: 'MGW_RPC_STREAM',
  MESSAGE: 'MESSAGE',
  SCHEDULE: 'SCHEDULE',
  HEADERS: 'HEADERS',
  MCP: 'MCP',
} as const;
export type ControllerType = (typeof ControllerType)[keyof typeof ControllerType];

export type HostType = string | string[];

export type ControllerTypeLike = string;

export const MethodType = {
  HTTP: 'HTTP',
  WEBSOCKET: 'WEBSOCKET',
  WEBSOCKET_FETCH: 'WEBSOCKET_FETCH',
  SOFA_RPC: 'SOFA_RPC',
  SOFA_RPC_STREAM: 'SOFA_RPC_STREAM',
  MGW_RPC: 'MGW_RPC',
  MGW_RPC_STREAM: 'MGW_RPC_STREAM',
  MESSAGE: 'MESSAGE',
  SCHEDULE: 'SCHEDULE',
} as const;
export type MethodType = (typeof MethodType)[keyof typeof MethodType];

export type MethodTypeLike = string;

export const HTTPMethodEnum = {
  GET: 'GET',
  POST: 'POST',
  PUT: 'PUT',
  DELETE: 'DELETE',
  PATCH: 'PATCH',
  OPTIONS: 'OPTIONS',
  HEAD: 'HEAD',
} as const;
export type HTTPMethodEnum = (typeof HTTPMethodEnum)[keyof typeof HTTPMethodEnum];

export const HTTPParamType = {
  QUERY: 'QUERY',
  QUERIES: 'QUERIES',
  BODY: 'BODY',
  PARAM: 'PARAM',
  REQUEST: 'REQUEST',
  HEADERS: 'HEADERS',
  COOKIES: 'COOKIES',
} as const;
export type HTTPParamType = (typeof HTTPParamType)[keyof typeof HTTPParamType];

export const MCPProtocols = {
  STDIO: 'STDIO',
  SSE: 'SSE',
  STREAM: 'STREAM',
} as const;
export type MCPProtocols = (typeof MCPProtocols)[keyof typeof MCPProtocols];
export const WebSocketParamType = {
  PARAM: 'PARAM',
  QUERY: 'QUERY',
  QUERIES: 'QUERIES',
  HEADERS: 'HEADERS',
  REQUEST: 'REQUEST',
  SOCKET: 'SOCKET',
  STREAM: 'STREAM',
  DATA: 'DATA',
  CLOSE: 'CLOSE',
  ERROR: 'ERROR',
  CLOSE_CODE: 'CLOSE_CODE',
  CLOSE_REASON: 'CLOSE_REASON',
} as const;
export type WebSocketParamType = (typeof WebSocketParamType)[keyof typeof WebSocketParamType];
export const WebSocketFetchMethodType = {
  DATA: 'DATA',
  CONNECTION: 'CONNECTION',
  OPEN: 'OPEN',
  ERROR: 'ERROR',
  CLOSE: 'CLOSE',
} as const;
export type WebSocketFetchMethodType = (typeof WebSocketFetchMethodType)[keyof typeof WebSocketFetchMethodType];
