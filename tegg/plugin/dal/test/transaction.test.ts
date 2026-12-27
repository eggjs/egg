import type { MysqlDataSourceManager } from '@eggjs/dal-plugin';
import { mm, type MockApplication } from '@eggjs/mock';
import { describe, afterEach, beforeAll, afterAll, it, expect, vi } from 'vite-plus/test';

import FooDAO from './fixtures/apps/dal-app/modules/dal/dal/dao/FooDAO.ts';
import { Foo } from './fixtures/apps/dal-app/modules/dal/Foo.ts';
import { FooService } from './fixtures/apps/dal-app/modules/dal/FooService.ts';
import { getFixtures } from './utils.ts';

describe('plugin/dal/test/transaction.test.ts', () => {
  let app: MockApplication;

  async function cleanTransactionRows(): Promise<void> {
    const mysqlDataSourceManager = await app.getEggObjectFromName<MysqlDataSourceManager>('mysqlDataSourceManager');
    const dataSource = mysqlDataSourceManager.get('dal', 'foo')!;
    // The CRUD suite uses this database concurrently. Only delete rows owned by this suite.
    await dataSource.query('delete from egg_foo where name in (?, ?, ?, ?)', [
      'insert_succeed_transaction_1',
      'insert_succeed_transaction_2',
      'insert_failed_transaction_1',
      'insert_failed_transaction_2',
    ]);
  }

  afterEach(async () => {
    return mm.restore();
  });

  beforeAll(async () => {
    app = mm.app({
      baseDir: getFixtures('apps/dal-app'),
    });
    await app.ready();
  }, 30_000);

  afterEach(cleanTransactionRows);

  afterAll(() => {
    return app.close();
  });

  it('should preserve unrelated rows when cleaning transaction fixtures', async () => {
    await app.mockModuleContextScope(async () => {
      const fooDao = await app.getEggObject(FooDAO);
      const foo = Foo.buildObj();
      foo.name = 'unrelated_transaction_cleanup';
      const { insertId } = await fooDao.insert(foo);
      try {
        await cleanTransactionRows();
        expect((await fooDao.findByPrimary(insertId))?.id).toBe(insertId);
        expect((await fooDao.delete(insertId)).affectedRows).toBe(1);
      } finally {
        await fooDao.delete(insertId);
      }
    });
  });

  describe('succeed transaction', () => {
    it('should commit', async () => {
      await app.mockModuleContextScope(async () => {
        const fooService = await app.getEggObject(FooService);
        const fooDao = await app.getEggObject(FooDAO);
        await fooService.succeedTransaction();
        const foo1 = await fooDao.findByName('insert_succeed_transaction_1');
        const foo2 = await fooDao.findByName('insert_succeed_transaction_2');
        expect(foo1.length).toBe(1);
        expect(foo2.length).toBe(1);
      });
    });
  });

  describe('failed transaction', () => {
    it('should rollback', async () => {
      await app.mockModuleContextScope(async () => {
        const fooService = await app.getEggObject(FooService);
        const fooDao = await app.getEggObject(FooDAO);
        await expect(async () => {
          await fooService.failedTransaction();
        }).rejects.toThrow(/mock error/);
        const foo1 = await fooDao.findByName('insert_failed_transaction_1');
        const foo2 = await fooDao.findByName('insert_failed_transaction_2');
        expect(foo1.length).toBe(0);
        expect(foo2.length).toBe(0);
      });
    });
  });

  describe('transaction should be isolated', () => {
    it('should rollback', async () => {
      await app.mockModuleContextScope(async () => {
        const fooService = await app.getEggObject(FooService);
        const fooDao = await app.getEggObject(FooDAO);
        const [failedRes, succeedRes] = await Promise.allSettled([
          fooService.failedTransaction(),
          fooService.succeedTransaction(),
        ]);
        expect(failedRes.status).toBe('rejected');
        expect(succeedRes.status).toBe('fulfilled');
        const foo1 = await fooDao.findByName('insert_failed_transaction_1');
        const foo2 = await fooDao.findByName('insert_failed_transaction_2');
        expect(foo1.length).toBe(0);
        expect(foo2.length).toBe(0);

        const foo3 = await fooDao.findByName('insert_succeed_transaction_1');
        const foo4 = await fooDao.findByName('insert_succeed_transaction_2');
        expect(foo3.length).toBe(1);
        expect(foo4.length).toBe(1);
      });
    });
  });

  describe('several apps in one process', () => {
    async function bootApp(): Promise<MockApplication> {
      const newApp = mm.app({
        baseDir: getFixtures('apps/dal-app'),
        cache: false,
      });
      await newApp.ready();
      return newApp;
    }

    it('should not use the data source of an app that has closed', async () => {
      const closedApp = await bootApp();
      await closedApp.close();
      const newApp = await bootApp();
      try {
        await newApp.mockModuleContextScope(async () => {
          const fooService = await newApp.getEggObject(FooService);
          const fooDao = await newApp.getEggObject(FooDAO);
          await fooService.succeedTransaction();
          await expect(fooService.failedTransaction()).rejects.toThrow(/mock error/);
          expect((await fooDao.findByName('insert_succeed_transaction_1')).length).toBe(1);
          expect((await fooDao.findByName('insert_failed_transaction_1')).length).toBe(0);
        });
      } finally {
        await newApp.close();
      }
    });

    it('should open a transaction only on the data source of the current app', async () => {
      const otherApp = await bootApp();
      try {
        const getDataSource = async (target: MockApplication) => {
          const manager = await target.getEggObjectFromName<MysqlDataSourceManager>('mysqlDataSourceManager');
          return manager.get('dal', 'foo')!;
        };
        const ownScope = vi.spyOn(await getDataSource(otherApp), 'beginTransactionScope');
        const foreignScope = vi.spyOn(await getDataSource(app), 'beginTransactionScope');
        await otherApp.mockModuleContextScope(async () => {
          const fooService = await otherApp.getEggObject(FooService);
          await fooService.succeedTransaction();
        });
        expect(ownScope).toHaveBeenCalledTimes(1);
        expect(foreignScope).not.toHaveBeenCalled();
      } finally {
        vi.restoreAllMocks();
        await otherApp.close();
      }
    });
  });
});
