import { PrototypeUtil, SingletonProto } from '@eggjs/core-decorator';
import { StackUtil } from '@eggjs/tegg-common-util';
import type { EggProtoImplClass, WebSocketControllerParams } from '@eggjs/tegg-types';
import { AccessLevel, ControllerType } from '@eggjs/tegg-types';

import { ControllerInfoUtil } from '../../util/ControllerInfoUtil.ts';
import { WebSocketInfoUtil } from '../../util/WebSocketInfoUtil.ts';

export function WebSocketController(param?: WebSocketControllerParams) {
  return function (constructor: EggProtoImplClass): void {
    ControllerInfoUtil.setControllerType(constructor, ControllerType.WEBSOCKET);
    if (param?.controllerName) {
      ControllerInfoUtil.setControllerName(constructor, param.controllerName);
    }
    if (param?.path) {
      WebSocketInfoUtil.setWebSocketPath(param.path, constructor);
    }
    if (param?.timeout !== undefined) {
      ControllerInfoUtil.setControllerTimeout(param.timeout, constructor);
    }

    const func = SingletonProto({
      accessLevel: AccessLevel.PUBLIC,
      name: param?.protoName,
    });
    func(constructor);

    PrototypeUtil.setFilePath(constructor, StackUtil.getCalleeFromStack(false, 5));
  };
}
