import type { Application } from 'egg';
import { afterEach, describe, expect, it } from 'vite-plus/test';

import App from '../src/app.ts';
import { getFixtures } from './utils.ts';

function createFakeApp(outDir: string): Application {
  return {
    baseDir: getFixtures('apps/app-with-modules'),
    config: { tegg: { readModuleOptions: {} } },
    loader: {
      getTypeFiles: () => [],
      outDir,
      allPlugins: {},
      lookupDirs: [],
      manifest: { getExtension: () => undefined },
    },
  } as unknown as Application;
}

describe('plugin/config/test/OutDir.test.ts', () => {
  let app: Application;

  // App's constructor mutates the shared ModuleConfigUtil config names
  afterEach(() => new App(app).beforeClose());

  it.each(['app', './app', 'app/', 'app/module-a'])('should not scan modules in outDir %j', (outDir) => {
    app = createFakeApp(outDir);
    new App(app).configWillLoad();
    expect(app.moduleConfigs.moduleA).toBeUndefined();
  });

  it.each(['.', './', '../dist', '../../app', 'dist+(app)', '{app,dist}'])(
    'should scan modules outside of outDir %j',
    (outDir) => {
      app = createFakeApp(outDir);
      new App(app).configWillLoad();
      expect(app.moduleConfigs.moduleA.name).toBe('moduleA');
    },
  );
});
