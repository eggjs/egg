import path from 'node:path';

import type { EggProtoImplClass } from '@eggjs/core-decorator';
import { globFiles } from '@eggjs/loader-fs/glob';
import { LoaderUtil } from '@eggjs/tegg-loader';
import type { Loader } from '@eggjs/tegg-types';

export class EggControllerLoader implements Loader {
  private readonly controllerDir: string;

  constructor(controllerDir: string) {
    this.controllerDir = controllerDir;
  }

  async load(): Promise<EggProtoImplClass[]> {
    const filePattern = LoaderUtil.filePattern();
    // empty when the app/controller dir not exists
    const files = globFiles(filePattern, { cwd: this.controllerDir }).map((file) =>
      path.join(this.controllerDir, file),
    );
    const protoClassList: EggProtoImplClass[] = [];
    for (const file of files) {
      const fileClazzList = await LoaderUtil.loadFile(file);
      for (const clazz of fileClazzList) {
        protoClassList.push(clazz);
      }
    }
    return protoClassList;
  }
}
