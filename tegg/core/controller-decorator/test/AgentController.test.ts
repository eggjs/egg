import assert from 'node:assert/strict';

import { PrototypeUtil } from '@eggjs/core-decorator';
import {
  AGENT_CONTROLLER_PROTO_IMPL_TYPE,
  AGENT_CONTROLLER_V2_PROTO_IMPL_TYPE,
  ControllerType,
  HTTPMethodEnum,
} from '@eggjs/tegg-types';
import { describe, it } from 'vite-plus/test';

import {
  AgentInfoUtil,
  ControllerMetaBuilderFactory,
  BodyParamMeta,
  PathParamMeta,
  QueryParamMeta,
  ControllerInfoUtil,
  MethodInfoUtil,
} from '../src/index.ts';
import { HTTPControllerMeta } from '../src/model/index.ts';
import { HTTPInfoUtil } from '../src/util/HTTPInfoUtil.ts';
import { AgentBarControllerV2 } from './fixtures/AgentBarControllerV2.ts';
import { AgentFooController } from './fixtures/AgentFooController.ts';

describe('core/controller-decorator/test/AgentController.test.ts', () => {
  describe('decorator metadata', () => {
    it('should set ControllerType.HTTP on the class', () => {
      const controllerType = ControllerInfoUtil.getControllerType(AgentFooController);
      assert.strictEqual(controllerType, ControllerType.HTTP);
    });

    it('should set AGENT_CONTROLLER metadata on the class', () => {
      assert.strictEqual(AgentInfoUtil.isAgentController(AgentFooController), true);
    });

    it('should set fixed base path /api/v1', () => {
      const httpPath = HTTPInfoUtil.getHTTPPath(AgentFooController);
      assert.strictEqual(httpPath, '/api/v1');
    });
  });

  describe('method HTTP metadata', () => {
    const methodRoutes = [
      { methodName: 'createThread', httpMethod: HTTPMethodEnum.POST, path: '/threads' },
      { methodName: 'getThread', httpMethod: HTTPMethodEnum.GET, path: '/threads/:id' },
      { methodName: 'getLatestRunId', httpMethod: HTTPMethodEnum.GET, path: '/threads/:id/latest-run' },
      { methodName: 'asyncRun', httpMethod: HTTPMethodEnum.POST, path: '/runs' },
      { methodName: 'streamRun', httpMethod: HTTPMethodEnum.POST, path: '/runs/stream' },
      { methodName: 'syncRun', httpMethod: HTTPMethodEnum.POST, path: '/runs/wait' },
      { methodName: 'getRun', httpMethod: HTTPMethodEnum.GET, path: '/runs/:id' },
      { methodName: 'cancelRun', httpMethod: HTTPMethodEnum.POST, path: '/runs/:id/cancel' },
    ];

    for (const route of methodRoutes) {
      it(`should set correct HTTP method for ${route.methodName}`, () => {
        const method = HTTPInfoUtil.getHTTPMethodMethod(AgentFooController, route.methodName);
        assert.strictEqual(method, route.httpMethod);
      });

      it(`should set correct HTTP path for ${route.methodName}`, () => {
        const path = HTTPInfoUtil.getHTTPMethodPath(AgentFooController, route.methodName);
        assert.strictEqual(path, route.path);
      });

      it(`should set ControllerType.HTTP on method ${route.methodName}`, () => {
        const controllerType = MethodInfoUtil.getMethodControllerType(AgentFooController, route.methodName);
        assert.strictEqual(controllerType, ControllerType.HTTP);
      });
    }
  });

  describe('parameter metadata', () => {
    it('should set BODY param at index 0 for asyncRun', () => {
      const paramType = HTTPInfoUtil.getHTTPMethodParamType(0, AgentFooController, 'asyncRun');
      assert.strictEqual(paramType, 'BODY');
    });

    it('should set BODY param at index 0 for streamRun', () => {
      const paramType = HTTPInfoUtil.getHTTPMethodParamType(0, AgentFooController, 'streamRun');
      assert.strictEqual(paramType, 'BODY');
    });

    it('should set BODY param at index 0 for syncRun', () => {
      const paramType = HTTPInfoUtil.getHTTPMethodParamType(0, AgentFooController, 'syncRun');
      assert.strictEqual(paramType, 'BODY');
    });

    it('should set PARAM at index 0 with name "id" for getThread', () => {
      const paramType = HTTPInfoUtil.getHTTPMethodParamType(0, AgentFooController, 'getThread');
      assert.strictEqual(paramType, 'PARAM');
      const paramName = HTTPInfoUtil.getHTTPMethodParamName(0, AgentFooController, 'getThread');
      assert.strictEqual(paramName, 'id');
    });

    it('should set PARAM at index 0 with name "id" for getRun', () => {
      const paramType = HTTPInfoUtil.getHTTPMethodParamType(0, AgentFooController, 'getRun');
      assert.strictEqual(paramType, 'PARAM');
      const paramName = HTTPInfoUtil.getHTTPMethodParamName(0, AgentFooController, 'getRun');
      assert.strictEqual(paramName, 'id');
    });

    it('should set PARAM at index 0 with name "id" for cancelRun', () => {
      const paramType = HTTPInfoUtil.getHTTPMethodParamType(0, AgentFooController, 'cancelRun');
      assert.strictEqual(paramType, 'PARAM');
      const paramName = HTTPInfoUtil.getHTTPMethodParamName(0, AgentFooController, 'cancelRun');
      assert.strictEqual(paramName, 'id');
    });

    it('should not have params for createThread', () => {
      const paramIndexList = HTTPInfoUtil.getParamIndexList(AgentFooController, 'createThread');
      assert.strictEqual(paramIndexList.length, 0);
    });
  });

  describe('context index', () => {
    it('should not set contextIndex on any method', () => {
      const methods = [
        'createThread',
        'getThread',
        'getLatestRunId',
        'asyncRun',
        'streamRun',
        'syncRun',
        'getRun',
        'cancelRun',
      ];
      for (const methodName of methods) {
        const contextIndex = MethodInfoUtil.getMethodContextIndex(AgentFooController, methodName);
        assert.strictEqual(contextIndex, undefined, `${methodName} should not have contextIndex`);
      }
    });
  });

  describe('AgentInfoUtil.setEnhanced / isEnhanced', () => {
    it('should return false before setEnhanced is called', () => {
      class NotEnhanced {}
      assert.strictEqual(AgentInfoUtil.isEnhanced(NotEnhanced), false);
    });

    it('should return true after setEnhanced is called', () => {
      class ToBeEnhanced {}
      AgentInfoUtil.setEnhanced(ToBeEnhanced);
      assert.strictEqual(AgentInfoUtil.isEnhanced(ToBeEnhanced), true);
    });
  });

  describe('default implementations', () => {
    it('should inject default stubs for all 9 route methods', () => {
      // AgentFooController only implements execRun (smart defaults pattern)
      // All 9 route methods should have stub defaults that throw
      const proto = AgentFooController.prototype as any;
      const routeMethods = [
        'createThread',
        'getThread',
        'getLatestRunId',
        'asyncRun',
        'streamRun',
        'getRunStream',
        'syncRun',
        'getRun',
        'cancelRun',
      ];
      for (const methodName of routeMethods) {
        assert(typeof proto[methodName] === 'function', `${methodName} should be a function`);
        assert.strictEqual(
          AgentInfoUtil.isNotImplemented(proto[methodName]),
          true,
          `${methodName} should be marked as AGENT_NOT_IMPLEMENTED`,
        );
      }
    });

    const stubMethods = [
      { name: 'createThread', args: [] },
      { name: 'getThread', args: ['thread_1'] },
      { name: 'getLatestRunId', args: ['thread_1'] },
      { name: 'asyncRun', args: [{ input: { messages: [] } }] },
      { name: 'streamRun', args: [{ input: { messages: [] } }] },
      { name: 'getRunStream', args: ['run_1', '0'] },
      { name: 'syncRun', args: [{ input: { messages: [] } }] },
      { name: 'getRun', args: ['run_1'] },
      { name: 'cancelRun', args: ['run_1'] },
    ];

    for (const { name, args } of stubMethods) {
      it(`should throw for unimplemented ${name}`, async () => {
        const instance = new AgentFooController() as any;
        await assert.rejects(() => instance[name](...args), new RegExp(`${name} not implemented`));
      });
    }
  });

  describe('HTTPControllerMetaBuilder integration', () => {
    it('should build metadata with 9 HTTPMethodMeta entries', () => {
      const meta = ControllerMetaBuilderFactory.build(AgentFooController, ControllerType.HTTP) as HTTPControllerMeta;
      assert(meta);
      assert.strictEqual(meta.methods.length, 9);
      assert.strictEqual(meta.path, '/api/v1');
    });

    it('should produce correct route metadata for each method', () => {
      const meta = ControllerMetaBuilderFactory.build(AgentFooController, ControllerType.HTTP) as HTTPControllerMeta;

      const createThread = meta.methods.find((m) => m.name === 'createThread')!;
      assert.strictEqual(createThread.path, '/threads');
      assert.strictEqual(createThread.method, HTTPMethodEnum.POST);
      assert.strictEqual(createThread.paramMap.size, 0);

      const getThread = meta.methods.find((m) => m.name === 'getThread')!;
      assert.strictEqual(getThread.path, '/threads/:id');
      assert.strictEqual(getThread.method, HTTPMethodEnum.GET);
      assert.deepStrictEqual(getThread.paramMap, new Map([[0, new PathParamMeta('id')]]));

      const getLatestRunId = meta.methods.find((m) => m.name === 'getLatestRunId')!;
      assert.strictEqual(getLatestRunId.path, '/threads/:id/latest-run');
      assert.strictEqual(getLatestRunId.method, HTTPMethodEnum.GET);
      assert.deepStrictEqual(getLatestRunId.paramMap, new Map([[0, new PathParamMeta('id')]]));

      const asyncRun = meta.methods.find((m) => m.name === 'asyncRun')!;
      assert.strictEqual(asyncRun.path, '/runs');
      assert.strictEqual(asyncRun.method, HTTPMethodEnum.POST);
      assert.deepStrictEqual(asyncRun.paramMap, new Map([[0, new BodyParamMeta()]]));

      const streamRun = meta.methods.find((m) => m.name === 'streamRun')!;
      assert.strictEqual(streamRun.path, '/runs/stream');
      assert.strictEqual(streamRun.method, HTTPMethodEnum.POST);
      assert.deepStrictEqual(streamRun.paramMap, new Map([[0, new BodyParamMeta()]]));

      const getRunStream = meta.methods.find((m) => m.name === 'getRunStream')!;
      assert.strictEqual(getRunStream.path, '/runs/:id/stream');
      assert.strictEqual(getRunStream.method, HTTPMethodEnum.GET);
      assert.deepStrictEqual(
        getRunStream.paramMap,
        new Map([
          [0, new PathParamMeta('id')],
          [1, new QueryParamMeta('lastSeq')],
        ]),
      );

      const syncRun = meta.methods.find((m) => m.name === 'syncRun')!;
      assert.strictEqual(syncRun.path, '/runs/wait');
      assert.strictEqual(syncRun.method, HTTPMethodEnum.POST);
      assert.deepStrictEqual(syncRun.paramMap, new Map([[0, new BodyParamMeta()]]));

      const getRun = meta.methods.find((m) => m.name === 'getRun')!;
      assert.strictEqual(getRun.path, '/runs/:id');
      assert.strictEqual(getRun.method, HTTPMethodEnum.GET);
      assert.deepStrictEqual(getRun.paramMap, new Map([[0, new PathParamMeta('id')]]));

      const cancelRun = meta.methods.find((m) => m.name === 'cancelRun')!;
      assert.strictEqual(cancelRun.path, '/runs/:id/cancel');
      assert.strictEqual(cancelRun.method, HTTPMethodEnum.POST);
      assert.deepStrictEqual(cancelRun.paramMap, new Map([[0, new PathParamMeta('id')]]));
    });

    it('should have all real paths start with /', () => {
      const meta = ControllerMetaBuilderFactory.build(AgentFooController, ControllerType.HTTP) as HTTPControllerMeta;
      for (const method of meta.methods) {
        const realPath = meta.getMethodRealPath(method);
        assert(realPath.startsWith('/'), `${method.name} real path "${realPath}" should start with /`);
      }
    });
  });
  describe('AgentControllerV2', () => {
    it('should mount the same route table at /api/v2', () => {
      const v1 = ControllerMetaBuilderFactory.build(AgentFooController, ControllerType.HTTP) as HTTPControllerMeta;
      const v2 = ControllerMetaBuilderFactory.build(AgentBarControllerV2, ControllerType.HTTP) as HTTPControllerMeta;

      assert.strictEqual(v2.path, '/api/v2');
      assert.strictEqual(v2.methods.length, v1.methods.length);
      // Same names, verbs and paths — only the prefix differs, so the two versions
      // cannot silently drift apart.
      const shape = (m: HTTPControllerMeta) => m.methods.map((x) => `${x.method} ${x.path} ${x.name}`).sort();
      assert.deepStrictEqual(shape(v2), shape(v1));
    });

    it('should carry the same class-level metadata as V1', () => {
      assert.strictEqual(ControllerInfoUtil.getControllerType(AgentBarControllerV2), ControllerType.HTTP);
      assert.strictEqual(AgentInfoUtil.isAgentController(AgentBarControllerV2), true);
      assert.strictEqual(HTTPInfoUtil.getHTTPPath(AgentBarControllerV2), '/api/v2');
    });

    it('should use its own proto impl type so the plugin can bind each contract separately', () => {
      const v1Type = PrototypeUtil.getProperty(AgentFooController)?.protoImplType;
      const v2Type = PrototypeUtil.getProperty(AgentBarControllerV2)?.protoImplType;
      assert.strictEqual(v1Type, AGENT_CONTROLLER_PROTO_IMPL_TYPE);
      assert.strictEqual(v2Type, AGENT_CONTROLLER_V2_PROTO_IMPL_TYPE);
      assert.notStrictEqual(v1Type, v2Type);
    });

    it('should leave V1 metadata untouched', () => {
      // Regression: an earlier attempt shared one decorator between the versions
      // and left V1's base path undefined.
      assert.strictEqual(HTTPInfoUtil.getHTTPPath(AgentFooController), '/api/v1');
      const v1 = ControllerMetaBuilderFactory.build(AgentFooController, ControllerType.HTTP) as HTTPControllerMeta;
      assert.strictEqual(v1.path, '/api/v1');
      assert.strictEqual(v1.methods.length, 9);
    });

    it('should inject not-implemented stubs for methods the V2 handler omits', async () => {
      const instance = new AgentBarControllerV2() as any;
      await assert.rejects(() => instance.cancelRun('run_1'), /cancelRun not implemented/);
    });
  });
});
