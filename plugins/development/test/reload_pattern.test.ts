import assert from 'node:assert/strict';
import path from 'node:path';

import type { Agent } from 'egg';
import { afterEach, beforeEach, describe, it, vi } from 'vite-plus/test';

import AgentBoot from '../src/agent.ts';
import { getFilepath } from './utils.ts';

describe('test/reload_pattern.test.ts', () => {
  const baseDir = getFilepath('development');

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function start(reloadPattern: string | string[]) {
    let onChange: (info: { path: string; event: string }) => void;
    const agent = {
      config: { baseDir, development: { reloadPattern, reloadOnDebug: true, watchDirs: [], ignoreDirs: [] } },
      logger: { warn() {} },
      watcher: { watch: (_dirs: string[], listener: typeof onChange) => (onChange = listener) },
    };
    await new AgentBoot(agent as unknown as Agent).didReady();

    /** Change a file, return the messages to the master */
    return (file: string) => {
      const messages: unknown[] = [];
      const send = Object.getOwnPropertyDescriptor(process, 'send');
      process.send = (message: unknown) => messages.push(message) > 0;
      try {
        onChange({ path: path.join(baseDir, file), event: 'change' });
        vi.runAllTimers();
      } finally {
        if (send) Object.defineProperty(process, 'send', send);
        else delete process.send;
      }
      return messages;
    };
  }

  it('should only reload when a changed file matches', async () => {
    const reload = [{ to: 'master', action: 'reload-worker' }];

    let change = await start(['**', '!**/*.css', '!**/app/schema']);
    assert.deepEqual(change('app/service/a.js'), reload);
    assert.deepEqual(change('app/service/a.css'), []);
    assert.deepEqual(change('app/schema/user.json'), []);

    change = await start('**/*.@(ts|mts)');
    assert.deepEqual(change('app/service/a.ts'), reload);
    assert.deepEqual(change('app/service/a.js'), []);
  });

  it('should fail to start with an unsupported pattern', async () => {
    await assert.rejects(start(['**/!(*.css)']), /TypeError: Unsupported glob pattern "\*\*\/!\(\*\.css\)"/);
  });
});
