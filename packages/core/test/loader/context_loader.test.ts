import assert from 'node:assert/strict';

import { request } from '@eggjs/supertest';
import { describe, it, beforeAll, afterAll } from 'vite-plus/test';

import { createApp, getFilepath, type Application } from '../helper.js';

describe('test/loader/context_loader.test.ts', () => {
  let app: Application;

  function createContext() {
    return Object.assign(Object.create(app.context), { app });
  }

  beforeAll(() => {
    app = createApp('context-loader');
    return app.loader.loadAll();
  });

  afterAll(async () => {
    await app.close();
  });

  it('should load files ', async () => {
    const directory = getFilepath('context-loader/app/depth');
    await app.loader.loadToContext(directory, 'depth');

    await request(app.callback())
      .get('/depth')
      .expect({
        one: 'context:one',
        two: 'context:two',
        three: 'context:three',
        four: 'context:four',
      })
      .expect(200);
  });

  it('should load different types', async () => {
    const directory = getFilepath('context-loader/app/type');
    await app.loader.loadToContext(directory, 'type');

    await request(app.callback())
      .get('/type')
      .expect({
        class: 'context',
        functionClass: 'context:config',
        generator: 'generator',
        object: 'object.get',
        number: 1,
      })
      .expect(200);
  });

  it('should use different cache key', async () => {
    const service1Dir = getFilepath('context-loader/app/service1');
    await app.loader.loadToContext(service1Dir, 'service1');
    const service2Dir = getFilepath('context-loader/app/service2');
    await app.loader.loadToContext(service2Dir, 'service2');

    await request(app.callback())
      .get('/service')
      .expect({
        service1: 'service1',
        service2: 'service2',
      })
      .expect(200);
  });

  it('should load file with pathname and config', async () => {
    const directory = getFilepath('context-loader/app/pathname');
    await app.loader.loadToContext(directory, 'pathname');

    await request(app.callback()).get('/pathname').expect('pathname.a.b.c').expect(200);

    await request(app.callback()).get('/config').expect('config').expect(200);
  });

  it('should load file with service', () => {
    return request(app.callback()).get('/BaseContextClass/service').expect('user:post').expect(200);
  });

  it('shares service getters but keeps instances and their contexts separate', () => {
    const first = createContext();
    const second = createContext();
    const user = Object.getOwnPropertyDescriptor(first.service, 'user');
    assert.ok(user);
    assert.deepEqual(user, Object.getOwnPropertyDescriptor(second.service, 'user'));
    assert.equal(user.enumerable, false);
    assert.equal(user.configurable, false);
    assert.equal(first.service._cache.size, 0);

    const firstUser = first.service.user;
    assert.equal(first.service.user, firstUser);
    assert.notEqual(firstUser, second.service.user);
    assert.equal(firstUser.ctx, first);
    assert.equal(second.service.user.ctx, second);
  });

  it('uses a replacement service only in new loaders', () => {
    const original = app.serviceClasses.user;
    const first = createContext().service;
    try {
      app.serviceClasses.user = app.serviceClasses.post;
      const second = createContext().service;
      assert.ok(first.user instanceof original);
      assert.ok(second.user instanceof app.serviceClasses.post);
    } finally {
      app.serviceClasses.user = original;
    }
  });
});
