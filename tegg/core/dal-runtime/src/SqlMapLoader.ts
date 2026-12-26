import { type BaseDaoType, TableModel } from '@eggjs/dal-decorator';
import { SqlType, type Logger, type SqlMap } from '@eggjs/tegg-types';

import { BaseSqlMapGenerator } from './BaseSqlMap.ts';
import { NunjucksUtils, type SqlTemplateSource } from './NunjucksUtil.ts';
import { TableSqlMap } from './TableSqlMap.ts';

export class SqlMapLoader {
  private readonly logger: Logger;
  private readonly tableModel: TableModel;
  private readonly clazzExtension: Record<string, SqlMap>;

  constructor(tableModel: TableModel, baseDaoClazz: BaseDaoType, logger: Logger) {
    this.clazzExtension = baseDaoClazz.clazzExtension;
    this.logger = logger;
    this.tableModel = tableModel;
  }

  private getSqlMap(): Record<string, SqlMap> {
    const baseSqlMapGenerator = new BaseSqlMapGenerator(this.tableModel, this.logger);
    const baseSqlMap = baseSqlMapGenerator.load();
    return {
      ...baseSqlMap,
      ...this.clazzExtension,
    };
  }

  precompile(): SqlTemplateSource[] {
    const templates: SqlTemplateSource[] = [];
    for (const [name, map] of Object.entries(this.getSqlMap())) {
      if (map.type === SqlType.BLOCK) continue;
      templates.push(NunjucksUtils.precompile(this.tableModel.clazz.name, name, map.sql || ''));
    }
    return templates;
  }

  load(): TableSqlMap {
    return new TableSqlMap(this.tableModel.clazz.name, this.getSqlMap());
  }
}
