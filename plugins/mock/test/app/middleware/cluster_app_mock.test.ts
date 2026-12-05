import { strict as assert } from 'node:assert';

import { describe, it, beforeAll, afterAll, afterEach } from 'vite-plus/test';

import mm, { type MockApplication } from '../../../src/index.ts';
import { getFixtures } from '../../helper.ts';

describe('test/app/middleware/cluster_app_mock.test.ts', () => {
  let app: MockApplication;
  beforeAll(() => {
    app = mm.app({
      baseDir: getFixtures('demo'),
    });
    return app.ready();
  });
  afterAll(() => app.close());

  afterEach(mm.restore);

  it('should return 422 when method missing', () => {
    return app.httpRequest().post('/__egg_mock_call_function').send({}).expect(422).expect({
      success: false,
      error: 'Missing method',
    });
  });

  it('should return 422 when args is not Array', () => {
    return app.httpRequest().post('/__egg_mock_call_function').send({ method: 'foo', args: 'hi' }).expect(422).expect({
      success: false,
      error: 'args should be an Array instance',
    });
  });

  it('should return 422 when method is not exists on app', () => {
    return app
      .httpRequest()
      .post('/__egg_mock_call_function')
      .send({ method: 'not_exists_method', args: [] })
      .expect(422)
      .expect({
        success: false,
        error: 'method "not_exists_method" not exists on app',
      });
  });

  it('waits for the app method and reports an asynchronous failure', async () => {
    mm(app, 'foo', async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      throw new Error('mock failed');
    });
    await app
      .httpRequest()
      .post('/__egg_mock_call_function')
      .send({ method: 'foo', args: [] })
      .expect(500)
      .expect({ success: false, error: 'mock failed' });
  });

  it('should recover error instance', async () => {
    let called = false;
    let callError: any;
    mm(app, 'foo', (_a: any, err: Error) => {
      called = true;
      callError = err;
    });

    const err = {
      __egg_mock_type: 'error',
      name: 'FooError',
      message: 'foo error fire',
      stack: 'error stack',
      foo: 'bar',
    };
    await app
      .httpRequest()
      .post('/__egg_mock_call_function')
      .send({ method: 'foo', args: [1, err] })
      .expect(200)
      .expect({
        success: true,
      });

    assert(called);
    assert(callError.name === 'FooError');
    assert(callError.stack === 'error stack');
    assert(callError.message === 'foo error fire');
    assert(callError.foo === 'bar');
  });
});
