import { mm, type MockApplication } from '@eggjs/mock';
import { describe, it, afterEach, beforeAll, afterAll, expect } from 'vite-plus/test';

import { getFixtures } from '../utils.ts';

describe('plugin/controller/test/http/middleware.test.ts', () => {
  let app: MockApplication;

  afterEach(() => {
    return mm.restore();
  });

  beforeAll(async () => {
    app = mm.app({
      baseDir: getFixtures('apps/controller-app'),
    });
    await app.ready();
  }, 30_000);

  afterAll(() => {
    return app.close();
  });

  it('global middleware should work', async () => {
    app.mockCsrf();
    // The counter lives in the fixture module, so other test files in the same worker also raise it.
    const first = await app.httpRequest().get('/middleware/global').expect(200);
    const second = await app.httpRequest().get('/middleware/global').expect(200);
    expect(first.body.count).toBeTypeOf('number');
    expect(second.body.count).toBe(first.body.count + 1);
  });

  it('method middleware should work', async () => {
    app.mockCsrf();
    await app
      .httpRequest()
      .get('/middleware/method')
      .expect(200)
      .expect((res) => {
        expect(res.body.log).toBe('use middleware');
      });
  });

  it('method middleware call module should work', async () => {
    app.mockCsrf();
    await app.httpRequest().get('/middleware/methodCallModule').expect(200);
  });

  it('aop controller middleware should work', async () => {
    app.mockCsrf();
    const res = await app.httpRequest().get('/aop/middleware/global').expect(200);
    expect(res.body).toEqual({
      method: 'global',
      count: 0,
      aopList: ['FooControllerAdvice', 'CountAdvice'],
    });
  });

  it('aop method middleware should work', async () => {
    app.mockCsrf();
    const res = await app.httpRequest().get('/aop/middleware/method').expect(200);
    expect(res.body).toEqual({
      method: 'middleware',
      aopList: ['FooControllerAdvice', 'CountAdvice', 'BarMethodAdvice', 'FooMethodAdvice'],
      count: 0,
    });
  });

  it('controller advice should observe the normalized body', async () => {
    app.mockCsrf();
    const res = await app.httpRequest().get('/controller-advice/success').expect(200);
    expect(res.body).toEqual({ wrapped: { success: true }, dependency: 'injected' });
  });

  it('controller advice should catch controller errors', async () => {
    app.mockCsrf();
    const res = await app.httpRequest().get('/controller-advice/error').expect(200);
    expect(res.body).toEqual({ wrapped: { message: 'controller advice error' }, dependency: 'injected' });
  });

  it('controller advice should catch controller timeouts', async () => {
    app.mockCsrf();
    const res = await app.httpRequest().get('/controller-advice/timeout').expect(200);
    expect(res.body).toEqual({ wrapped: { message: 'timeout' }, dependency: 'injected' });
  });

  it('controller advice should run outside method pointcuts', async () => {
    app.mockCsrf();
    const res = await app.httpRequest().get('/controller-advice/pointcut').expect(200);
    expect(res.body).toEqual({
      method: {
        wrapped: { success: true, pointcut: true },
        dependency: 'injected',
      },
      adviceContext: {
        controller: 'ControllerAdviceController',
        method: 'pointcut',
        args: 0,
      },
    });
  });
});
