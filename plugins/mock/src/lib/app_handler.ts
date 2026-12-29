import { debuglog } from 'node:util';

import ApplicationUnittest from '../app/extend/application.ts';
import { createApp } from './app.ts';
import { restore } from './restore.ts';
import { getEggOptions } from './utils.ts';

const debug = debuglog('egg/mock/lib/app_handler');

const mockState = globalThis as typeof globalThis & {
  __eggMockAppInstance: ApplicationUnittest | null;
};

mockState.__eggMockAppInstance = null;

export function setupApp(): ApplicationUnittest {
  let app = mockState.__eggMockAppInstance!;
  if (app) {
    debug('return exists app');
    return app;
  }

  const options = getEggOptions();
  app = createApp(options) as unknown as ApplicationUnittest;
  // Skip hook registration when vitest setup_vitest.ts is handling the lifecycle
  const vitestSetup = (globalThis as Record<string, unknown>).__eggMockVitestSetup;
  if (!vitestSetup) {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    if (typeof beforeAll === 'function') {
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      // jest
      beforeAll(() => app.ready());
    }
    // @ts-ignore
    if (typeof afterEach === 'function') {
      // jest
      // @ts-ignore
      afterEach(() => app.backgroundTasksFinished());
      // @ts-ignore
      afterEach(restore);
    }
  }
  mockState.__eggMockAppInstance = app;
  return app;
}

export function getBootstrapApp(): ApplicationUnittest {
  return mockState.__eggMockAppInstance!;
}
