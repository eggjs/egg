import { Advice, type AdviceContext, type IAdvice } from '@eggjs/aop-decorator';
import { AccessLevel, type EggProtoImplClass, Inject, ObjectInitType } from '@eggjs/core-decorator';
import { MysqlDataSource } from '@eggjs/dal-runtime';
import { PropagationType } from '@eggjs/tegg-types';

import { MysqlDataSourceManager } from './MysqlDataSourceManager.ts';

export interface TransactionalParams {
  propagation: PropagationType;
  dataSourceGetter: () => MysqlDataSource;
  /** The data source manager of the app that added the pointcut. */
  dataSourceManager?: MysqlDataSourceManager;
}

@Advice({
  accessLevel: AccessLevel.PUBLIC,
  initType: ObjectInitType.SINGLETON,
})
export class TransactionalAOP implements IAdvice<EggProtoImplClass, TransactionalParams> {
  @Inject()
  private readonly mysqlDataSourceManager: MysqlDataSourceManager;

  public async around(
    ctx: AdviceContext<EggProtoImplClass, TransactionalParams>,
    next: () => Promise<any>,
  ): Promise<void> {
    const { propagation, dataSourceGetter, dataSourceManager } = ctx.adviceParams!;
    // Pointcuts are stored on the class, so a class carries one from every app in the process that loaded it.
    // Only the one from the current app applies. The data source of another app may already be closed.
    if (dataSourceManager && dataSourceManager !== this.mysqlDataSourceManager) {
      return await next();
    }
    const dataSource = dataSourceGetter();
    if (propagation === PropagationType.ALWAYS_NEW) {
      return await dataSource.beginTransactionScope(next);
    }
    return await dataSource.beginTransactionScope(next);
  }
}
