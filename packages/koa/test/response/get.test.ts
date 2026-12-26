import assert from 'node:assert/strict';

import { describe, it } from 'vite-plus/test';

import { response } from '../test-helpers/context.ts';

describe('ctx.response.get(name)', () => {
  it('reads a single header without copying all headers', () => {
    const res = response();
    res.res.getHeaders = () => assert.fail('unexpected call to getHeaders()');
    res.set('Content-Type', 'text/plain');
    res.set('Set-Cookie', ['a=1', 'b=2']);

    assert.equal(res.get('content-TYPE'), 'text/plain');
    assert.deepEqual(res.get('set-cookie'), ['a=1', 'b=2']);
    assert.equal(res.get('missing'), '');
  });
});
