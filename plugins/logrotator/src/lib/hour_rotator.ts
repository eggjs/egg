import path from 'node:path';
import { debuglog } from 'node:util';

import { exists, YYYYMMDD } from 'utility';

import { LogRotator, type RotateFile } from './rotator.ts';

const debug = debuglog('egg/logrotator/lib/hour_rotator');

// rotate log by hour
// rename from foo.log to foo.log.YYYY-MM-DD-HH
export class HourRotator extends LogRotator {
  async getRotateFiles(): Promise<Map<string, RotateFile>> {
    const files = new Map<string, RotateFile>();
    const logDir = this.app.config.logger.dir;
    const filesRotateByHour = this.app.config.logrotator.filesRotateByHour ?? [];

    for (let logPath of filesRotateByHour) {
      // support relative path
      if (!path.isAbsolute(logPath)) {
        logPath = path.join(logDir, logPath);
      }
      const stat = await exists(logPath);
      if (!stat) {
        continue;
      }
      this._setFile(logPath, files);
    }

    return files;
  }

  get hourDelimiter(): string {
    return this.app.config.logrotator.hourDelimiter;
  }

  _setFile(srcPath: string, files: Map<string, RotateFile>): void {
    if (!files.has(srcPath)) {
      const ext = this.app.config.logrotator.gzip === true ? '.gz' : '';
      const date = new Date(Date.now() - 3_600_000);
      const hour = String(date.getHours()).padStart(2, '0');
      const targetPath = `${srcPath}.${YYYYMMDD(date)}${this.hourDelimiter}${hour}${ext}`;
      debug('set file %s => %s', srcPath, targetPath);
      files.set(srcPath, { srcPath, targetPath });
    }
  }
}
