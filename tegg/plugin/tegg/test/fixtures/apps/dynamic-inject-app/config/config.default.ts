import path from 'node:path';

import { type EggAppConfig, type EggAppInfo } from 'egg';

// The app code and the tegg loader import these files at the same time. If Vitest has not compiled
// them yet, it can evaluate a file twice, and the app code then holds a class that has no proto.
// Egg loads the config before both, so import the classes here to evaluate them only once.
import '../modules/dynamic-inject-module/HelloService.ts';
import '../modules/dynamic-inject-module/SingletonHelloService.ts';

export default function (appInfo: EggAppInfo): EggAppConfig {
  const config = {
    keys: 'test key',
    customLogger: {
      xxLogger: {
        file: path.join(appInfo.root, 'logs/xx.log'),
      },
    },
    security: {
      csrf: {
        ignoreJSON: false,
      },
    },
  };
  return config as unknown as EggAppConfig;
}
