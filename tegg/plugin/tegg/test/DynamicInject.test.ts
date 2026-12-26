import assert from 'node:assert/strict';

import { mm, type MockApplication } from '@eggjs/mock';
import { describe, it, afterAll, afterEach, beforeAll } from 'vite-plus/test';

// The app loads these classes through both the tegg loader and the controller. In a worker that
// earlier test files used, each path can evaluate the file again, and `getEggObject()` then gets a
// class that has no proto. Evaluate them once here, before the app boots.
import './fixtures/apps/dynamic-inject-app/modules/dynamic-inject-module/HelloService.ts';
import './fixtures/apps/dynamic-inject-app/modules/dynamic-inject-module/SingletonHelloService.ts';
import { getAppBaseDir } from './utils.ts';

describe('plugin/tegg/test/DynamicInject.test.ts', () => {
  let app: MockApplication;

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => {
    return mm.restore();
  });

  beforeAll(async () => {
    app = mm.app({
      baseDir: getAppBaseDir('dynamic-inject-app'),
    });
    await app.ready();
  }, 30_000);

  it('dynamic inject should work', async () => {
    app.mockCsrf();
    const res = await app.httpRequest().get('/dynamicInject').expect(200);
    assert.deepStrictEqual(res.body, [
      'hello, foo(context:0)',
      'hello, bar(context:0)',
      'hello, foo(singleton:0)',
      'hello, bar(singleton:0)',
    ]);
  });

  it('singleton dynamic inject should work', async () => {
    app.mockCsrf();
    const res = await app.httpRequest().get('/singletonDynamicInject').expect(200);
    assert.deepStrictEqual(res.body, ['hello, foo(singleton:1)', 'hello, bar(singleton:1)']);
  });
});
