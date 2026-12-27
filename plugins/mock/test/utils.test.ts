import { strict as assert } from 'node:assert';
import fs from 'node:fs';

import { afterEach, describe, it, vi } from 'vite-plus/test';

import { rimraf, rimrafSync } from '../src/lib/utils.ts';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;

describe('test/utils.test.ts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(process, 'platform', platform);
  });

  function setPlatform(value: NodeJS.Platform) {
    Object.defineProperty(process, 'platform', { ...platform, value });
  }

  function createError(code: string) {
    return Object.assign(new Error(`mock ${code}`), { code });
  }

  it('should remove a file again on Windows while another process has it open', async () => {
    setPlatform('win32');
    const rm = vi.spyOn(fs.promises, 'rm').mockRejectedValueOnce(createError('EBUSY')).mockResolvedValue();
    await rimraf('foo');
    assert.equal(rm.mock.calls.length, 2);

    const rmSync = vi
      .spyOn(fs, 'rmSync')
      .mockImplementationOnce(() => {
        throw createError('EPERM');
      })
      .mockReturnValue();
    rimrafSync('foo');
    assert.equal(rmSync.mock.calls.length, 2);
  });

  it('should not try again on other systems or after other errors', async () => {
    const rm = vi.spyOn(fs.promises, 'rm').mockRejectedValue(createError('EBUSY'));
    const rmSync = vi.spyOn(fs, 'rmSync').mockImplementation(() => {
      throw createError('EBUSY');
    });
    setPlatform('linux');
    await assert.rejects(rimraf('foo'), /mock EBUSY/);
    assert.throws(() => rimrafSync('foo'), /mock EBUSY/);

    rm.mockRejectedValue(createError('EACCES'));
    setPlatform('win32');
    await assert.rejects(rimraf('foo'), /mock EACCES/);
    assert.equal(rm.mock.calls.length, 2);
    assert.equal(rmSync.mock.calls.length, 1);
  });
});
