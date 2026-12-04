import path from 'node:path';

import coffee from 'coffee';
import { it } from 'vite-plus/test';

import { resolveTypeScriptCompiler } from '../../../../scripts/test/resolve-typescript.mjs';

it('should check enum value', async () => {
  const tsc = resolveTypeScriptCompiler(import.meta.url);
  await coffee
    .fork(tsc, ['--noEmit', '-p', './tsconfig.json'], {
      cwd: path.join(__dirname, 'fixtures/modules/wrong-enum-module'),
    })
    // .debug()
    .expect('stdout', /Argument of type '"WRONG_ENUM"' is not assignable to parameter of type 'ContextHelloType'/)
    .notExpect('code', 0)
    .end();
});

it('should check extends', async () => {
  const tsc = resolveTypeScriptCompiler(import.meta.url);
  await coffee
    .fork(tsc, ['--noEmit', '-p', './tsconfig.json'], {
      cwd: path.join(__dirname, 'fixtures/modules/wrong-extends-module'),
    })
    // .debug()
    .expect(
      'stdout',
      / Property 'hello' is missing in type 'BarContextHello' but required in type 'AbstractContextHello'/,
    )
    .notExpect('code', 0)
    .end();
});
