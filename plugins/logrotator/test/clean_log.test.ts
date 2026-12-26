import fs from 'node:fs';
import fsPromises, { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';

import { mm, type MockApplication } from '@eggjs/mock';
import { FileTransport } from 'egg-logger';
import { describe, it, beforeEach, afterEach, expect, vi } from 'vite-plus/test';

import { daysAgo, getFixtures } from './utils.ts';

const schedule = path.join(import.meta.dirname, '../src/app/schedule/clean_log');

describe('test/clean_log.test.ts', () => {
  afterEach(mm.restore);
  afterEach(() => {
    vi.useRealTimers();
  });

  let app: MockApplication;
  let logDir: string;
  beforeEach(async () => {
    app = mm.app({
      baseDir: getFixtures('clean-log'),
      cache: false,
    });
    await app.ready();
    logDir = app.config.logger.dir;
    const bizLogger = app.loggers.get('bizLogger');
    expect(bizLogger).toBeDefined();
    bizLogger!.set(
      'anotherFile',
      new FileTransport({
        file: path.join(app.config.customLogger.bizLogger.file, '..', 'another-biz.log'),
      }),
    );
  });
  afterEach(() => app.close());

  it('should keep config stable', () => {
    expect(app.config.logrotator).toMatchSnapshot();
  });

  it.skipIf(process.platform === 'win32')('should clean log by maxDays', async () => {
    vi.setSystemTime(new Date('2024-03-31T00:30:00'));
    const customDir = path.dirname(app.config.customLogger.bizLogger.file);
    const keep = ['2024-03-31', '2024-03-30', '2024-03-24', '2024-03-01', '2024-02-29'].map((date) =>
      path.join(logDir, `foo.log.${date}`),
    );
    const expired = ['2024-02-28', '2024-02-27', '2024-02-10', '2023-09-30', '2023-03-31'].map((date) =>
      path.join(logDir, `foo.log.${date}`),
    );
    for (const name of ['biz.log', 'another-biz.log']) {
      keep.push(path.join(customDir, `${name}.2024-02-29`));
      expired.push(path.join(customDir, `${name}.2023-03-31`));
    }

    for (const file of [...keep, ...expired]) {
      fs.writeFileSync(file, 'foo');
    }
    await app.runSchedule(schedule);

    for (const file of keep) {
      expect(fs.existsSync(file), file).toBe(true);
    }
    for (const file of expired) {
      expect(fs.existsSync(file), file).toBe(false);
    }
  });

  it.each(['0000-00-00', '2023-02-29', '20230228'])(
    'should keep logs with an invalid date or format (%s)',
    async (suffix) => {
      const file = path.join(logDir, `foo.log.${suffix}`);
      fs.writeFileSync(file, 'foo');

      await app.runSchedule(schedule);

      expect(fs.existsSync(file)).toBe(true);
    },
  );

  it.each(['-', '_'])('should clean hourly logs with delimiter %s', async (delimiter) => {
    const file = path.join(logDir, `foo.log.${daysAgo(33)}${delimiter}00`);
    fs.writeFileSync(file, 'foo');

    await app.runSchedule(schedule);

    expect(fs.existsSync(file)).toBe(false);
  });

  it('should error when readdir err', async () => {
    mm(fsPromises, 'readdir', async (dir: string) => {
      throw new Error(`Permission: readdir ${dir}`);
    });
    let message = '';
    mm(app.coreLogger, 'error', (err: Error) => (message = err.message));

    const filepath = `foo.log.${daysAgo(35)}`;
    fs.writeFileSync(path.join(logDir, filepath), 'foo');

    await app.runSchedule(schedule);

    expect(message).toMatch(/Permission: readdir/);
    // unlink error, file should exist
    expect(fs.existsSync(path.join(logDir, filepath))).toBe(true);
  });

  it('should ignore clean when exception', async () => {
    mm(fsPromises, 'unlink', async (file: string) => {
      throw new Error(`unlink ${file} error`);
    });
    let message = '';
    mm(app.coreLogger, 'error', (err: Error) => (message = err.message));

    const filepath = `foo.log.${daysAgo(34)}`;
    fs.writeFileSync(path.join(logDir, filepath), 'foo');

    await app.runSchedule(schedule);

    expect(message).toMatch(/unlink .*?foo.log.\d{4}-\d{2}-\d{2} error$/);
    // unlink error, file should exist
    expect(fs.existsSync(path.join(logDir, filepath))).toBe(true);
  });

  it('should disable clean log when set maxDays = 0', async () => {
    mm(app.config.logrotator, 'maxDays', 0);
    const files = [0, 1, 7, 31, 32, 33].map((days) => path.join(logDir, `foo.log.${daysAgo(days)}`));
    for (const file of files) {
      fs.writeFileSync(file, 'foo');
    }

    await app.runSchedule(schedule);

    for (const file of files) {
      expect(fs.existsSync(file), file).toBe(true);
    }
  });

  // windows can't remove un close file, ignore it
  it.skipIf(process.platform === 'win32')('should ignore when log dir not exists', async () => {
    let message: string | undefined;
    mm(app.coreLogger, 'error', (err: Error) => (message = err.message));

    const customLoggerDir = path.join(app.config.customLogger.bizLogger.file, '..');
    const logfile = path.join(customLoggerDir, `biz.log.${daysAgo(365)}`);
    fs.writeFileSync(logfile, 'foo');
    await rm(customLoggerDir, { recursive: true, force: true });

    await app.runSchedule(schedule);
    expect(message).toBeUndefined();
    await mkdir(customLoggerDir, { recursive: true });
  });
});
