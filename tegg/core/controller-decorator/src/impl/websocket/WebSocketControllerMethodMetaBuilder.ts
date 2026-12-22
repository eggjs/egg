import path from 'node:path';

import { ClassUtil } from '@eggjs/metadata';
import { WebSocketParamType } from '@eggjs/tegg-types';
import type { EggProtoImplClass } from '@eggjs/tegg-types';

import { WebSocketMethodMeta, WebSocketParamMeta, WebSocketParamMetaUtil } from '../../model/index.ts';
import { HTTPPriorityUtil } from '../../util/HTTPPriorityUtil.ts';
import { MethodInfoUtil } from '../../util/MethodInfoUtil.ts';
import { MethodValidator } from '../../util/validator/MethodValidator.ts';
import { WebSocketInfoUtil } from '../../util/WebSocketInfoUtil.ts';

export class WebSocketControllerMethodMetaBuilder {
  private readonly clazz: EggProtoImplClass;
  private readonly methodName: string;

  constructor(clazz: EggProtoImplClass, methodName: string) {
    this.clazz = clazz;
    this.methodName = methodName;
  }

  private checkParamDecorators() {
    const method = this.clazz.prototype[this.methodName];
    const functionLength = method.length;
    const paramIndexList = WebSocketInfoUtil.getCompatibleParamIndexList(this.clazz, this.methodName);
    const contextIndex = MethodInfoUtil.getMethodContextIndex(this.clazz, this.methodName);
    const hasAnnotationParamCount =
      typeof contextIndex === 'undefined' ? paramIndexList.length : paramIndexList.length + 1;
    const maxParamCount = Math.max(functionLength, hasAnnotationParamCount);

    for (let i = 0; i < maxParamCount; ++i) {
      if (i === contextIndex) {
        continue;
      }
      const paramType = WebSocketInfoUtil.getCompatibleMethodParamType(i, this.clazz, this.methodName);
      if (!paramType) {
        const classDesc = ClassUtil.classDescription(this.clazz);
        throw new Error(
          `${classDesc}:${this.methodName} param ${i} has no websocket param type, Please add @HTTPParam, @HTTPQuery, @HTTPQueries, @HTTPHeaders, @Request, @WebSocketSocket, @WebSocketStream or @Context`,
        );
      }
    }
  }

  private buildParamType(webSocketPath: string): Map<number, WebSocketParamMeta> {
    this.checkParamDecorators();

    const paramTypeMap = new Map<number, WebSocketParamMeta>();
    const paramIndexList = WebSocketInfoUtil.getCompatibleParamIndexList(this.clazz, this.methodName);
    for (const paramIndex of paramIndexList) {
      const paramType = WebSocketInfoUtil.getCompatibleMethodParamType(paramIndex, this.clazz, this.methodName)!;
      if (this.isFetchOnlyParamType(paramType)) {
        const classDesc = ClassUtil.classDescription(this.clazz);
        throw new Error(`${classDesc}:${this.methodName} param ${paramIndex} is websocket fetch only`);
      }
      const paramName = WebSocketInfoUtil.getCompatibleMethodParamName(paramIndex, this.clazz, this.methodName);
      const paramMeta = WebSocketParamMetaUtil.createParam(paramType, paramName);

      try {
        paramMeta.validate(webSocketPath);
      } catch (e) {
        if (!(e instanceof Error)) throw e;
        const classDesc = ClassUtil.classDescription(this.clazz);
        e.message = `build websocket controller ${classDesc} method ${this.methodName} param ${paramName} failed: ${e.message}`;
        throw e;
      }

      paramTypeMap.set(paramIndex, paramMeta);
    }
    return paramTypeMap;
  }

  private isFetchOnlyParamType(paramType: WebSocketParamType) {
    return (
      paramType === WebSocketParamType.DATA ||
      paramType === WebSocketParamType.CLOSE ||
      paramType === WebSocketParamType.ERROR ||
      paramType === WebSocketParamType.CLOSE_CODE ||
      paramType === WebSocketParamType.CLOSE_REASON
    );
  }

  getPriority(): number {
    const priority = WebSocketInfoUtil.getWebSocketMethodPriority(this.clazz, this.methodName);
    if (priority !== undefined) {
      return priority;
    }
    const controllerPath = WebSocketInfoUtil.getWebSocketPath(this.clazz);
    const methodPath = WebSocketInfoUtil.getWebSocketMethodPath(this.clazz, this.methodName)!;
    const realPath = controllerPath ? path.posix.join(controllerPath, methodPath) : methodPath;
    const defaultPriority = HTTPPriorityUtil.calcPathPriority(realPath);
    if (defaultPriority > HTTPPriorityUtil.DEFAULT_PRIORITY) {
      throw new Error(`path ${realPath} is too long, should set priority manually`);
    }
    return defaultPriority;
  }

  build(): WebSocketMethodMeta | undefined {
    MethodValidator.validate(this.clazz, this.methodName);
    const controllerType = MethodInfoUtil.getMethodControllerType(this.clazz, this.methodName);
    if (!controllerType) {
      return undefined;
    }
    const parentPath = WebSocketInfoUtil.getWebSocketPath(this.clazz);
    const webSocketPath = WebSocketInfoUtil.getWebSocketMethodPath(this.clazz, this.methodName)!;
    const contextIndex = MethodInfoUtil.getMethodContextIndex(this.clazz, this.methodName);
    const middlewares = MethodInfoUtil.getMethodMiddlewares(this.clazz, this.methodName);
    const hosts = MethodInfoUtil.getMethodHosts(this.clazz, this.methodName);
    const realPath = parentPath ? path.posix.join(parentPath, webSocketPath) : webSocketPath;
    const paramTypeMap = this.buildParamType(realPath);
    const priority = this.getPriority();
    const timeout = MethodInfoUtil.getMethodTimeout(this.clazz, this.methodName);
    return new WebSocketMethodMeta(
      this.methodName,
      webSocketPath,
      middlewares,
      contextIndex,
      paramTypeMap,
      priority,
      hosts,
      timeout,
    );
  }
}
