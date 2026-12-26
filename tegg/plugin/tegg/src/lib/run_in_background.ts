import { BackgroundTaskHelper } from '@eggjs/background-task';
import { PrototypeUtil } from '@eggjs/core-decorator';
import type { EggPrototype } from '@eggjs/metadata';
import { TEGG_CONTEXT } from '@eggjs/module-common';
import type { Application, Context } from 'egg';

import { getCalleeFromStack } from './Utils.ts';

export const LONG_STACK_DELIMITER = '\n --------------------\n';

type BackgroundScope = ((ctx: Context) => Promise<any>) & { _name?: unknown };

function addLongStackTrace(err: Error, causeError: Error) {
  const callSiteStack = causeError.stack;
  if (!callSiteStack || typeof callSiteStack !== 'string') {
    return;
  }
  const index = callSiteStack.indexOf('\n');
  if (index !== -1) {
    err.stack += LONG_STACK_DELIMITER + callSiteStack.substring(index + 1);
  }
}

export function hijackRunInBackground(app: Application): void {
  const eggRunInBackground = app.context.runInBackground;
  app.context.runInBackground = function runInBackground(this: Context, scope: BackgroundScope) {
    if (!this[TEGG_CONTEXT]) {
      return Reflect.apply(eggRunInBackground, this, [scope]);
    }
    const caseError = new Error('cause');
    let resolveBackgroundTask: () => void;
    const backgroundTaskPromise = new Promise<void>((resolve) => {
      resolveBackgroundTask = resolve;
    });
    const taskName = scope._name || scope.name || getCalleeFromStack(true, 2);
    scope._name = taskName;
    // Infer the wrapper name for logs and stack traces. Redefining it puts the function in V8 dictionary mode.
    const key = typeof taskName === 'string' ? taskName : 'newScope';
    const newScope = {
      [key]: async () => {
        try {
          await scope(this);
        } catch (e) {
          addLongStackTrace(e as Error, caseError);
          throw e;
        } finally {
          resolveBackgroundTask();
        }
      },
    }[key];
    if (typeof taskName !== 'string') {
      Object.defineProperty(newScope, 'name', { value: taskName });
    }
    Reflect.apply(eggRunInBackground, this, [newScope]);

    const proto = PrototypeUtil.getClazzProto(BackgroundTaskHelper);
    const eggObject = app.eggContainerFactory.getEggObject(proto as EggPrototype);
    const backgroundTaskHelper = eggObject.obj as BackgroundTaskHelper;
    backgroundTaskHelper.run(async () => {
      await backgroundTaskPromise;
    });
  };
}
