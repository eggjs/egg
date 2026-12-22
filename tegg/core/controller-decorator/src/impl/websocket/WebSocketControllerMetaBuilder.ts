import assert from 'node:assert';

import { PrototypeUtil } from '@eggjs/core-decorator';
import { ClassUtil } from '@eggjs/metadata';
import { ObjectUtils } from '@eggjs/tegg-common-util';
import type { EggProtoImplClass } from '@eggjs/tegg-types';
import { ControllerType } from '@eggjs/tegg-types';

import { ControllerMetaBuilderFactory } from '../../builder/ControllerMetaBuilderFactory.ts';
import { WebSocketControllerMeta, WebSocketMethodMeta } from '../../model/index.ts';
import { ControllerInfoUtil } from '../../util/ControllerInfoUtil.ts';
import { ControllerMetadataUtil } from '../../util/ControllerMetadataUtil.ts';
import { ControllerValidator } from '../../util/validator/ControllerValidator.ts';
import { WebSocketInfoUtil } from '../../util/WebSocketInfoUtil.ts';
import { WebSocketControllerMethodMetaBuilder } from './WebSocketControllerMethodMetaBuilder.ts';

export class WebSocketControllerMetaBuilder {
  private readonly clazz: EggProtoImplClass;

  constructor(clazz: EggProtoImplClass) {
    this.clazz = clazz;
  }

  private buildMethod(): WebSocketMethodMeta[] {
    const methodNames = new Set(ObjectUtils.getProperties(this.clazz.prototype));
    const methods: WebSocketMethodMeta[] = [];
    for (const methodName of methodNames) {
      const builder = new WebSocketControllerMethodMetaBuilder(this.clazz, methodName);
      const methodMeta = builder.build();
      if (methodMeta) {
        methods.push(methodMeta);
      }
    }
    return methods;
  }

  build(): WebSocketControllerMeta {
    ControllerValidator.validate(this.clazz);
    const controllerType = ControllerInfoUtil.getControllerType(this.clazz);
    assert(controllerType === ControllerType.WEBSOCKET, 'invalid controller type');
    const webSocketPath = WebSocketInfoUtil.getWebSocketPath(this.clazz);
    const middlewares = ControllerInfoUtil.getControllerMiddlewares(this.clazz);
    const methods = this.buildMethod();
    const clazzName = this.clazz.name;
    const controllerName = ControllerInfoUtil.getControllerName(this.clazz) || clazzName;
    const property = PrototypeUtil.getProperty(this.clazz);
    const protoName = property!.name as string;
    const hosts = ControllerInfoUtil.getControllerHosts(this.clazz);
    const timeout = ControllerInfoUtil.getControllerTimeout(this.clazz);
    const metadata = new WebSocketControllerMeta(
      clazzName,
      protoName,
      controllerName,
      webSocketPath,
      middlewares,
      methods,
      hosts,
      timeout,
    );
    ControllerMetadataUtil.setControllerMetadata(this.clazz, metadata);
    for (const method of metadata.methods) {
      const realPath = metadata.getMethodRealPath(method);
      if (!realPath.startsWith('/')) {
        const desc = ClassUtil.classDescription(this.clazz);
        throw new Error(`class ${desc} method ${method.name} path ${realPath} not start with /`);
      }
    }
    return metadata;
  }

  static create(this: void, clazz: EggProtoImplClass): WebSocketControllerMetaBuilder {
    return new WebSocketControllerMetaBuilder(clazz);
  }
}

ControllerMetaBuilderFactory.registerControllerMetaBuilder(
  ControllerType.WEBSOCKET,
  WebSocketControllerMetaBuilder.create,
);
