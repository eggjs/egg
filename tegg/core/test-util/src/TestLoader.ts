import path from 'node:path';

import type { EggProtoImplClass } from '@eggjs/core-decorator';
import { globFiles } from '@eggjs/loader-fs/glob';
import type { Loader } from '@eggjs/metadata';

import { LoaderUtil } from './LoaderUtil.ts';

export class TestLoader implements Loader {
  private readonly moduleDir: string;

  constructor(moduleDir: string) {
    this.moduleDir = moduleDir;
  }

  async load(): Promise<EggProtoImplClass[]> {
    const protoClassList: EggProtoImplClass[] = [];
    const files = globFiles(['**/*', '!**/node_modules/**', '!**/*.d.ts'], {
      cwd: this.moduleDir,
    });
    for (const file of files) {
      const realPath = path.join(this.moduleDir, file);
      const protoClazz = await LoaderUtil.loadFile(realPath);
      if (!protoClazz) {
        continue;
      }
      protoClassList.push(protoClazz);
    }
    return protoClassList;
  }
}
