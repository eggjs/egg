import { rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { scheduler } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export function getSourceDirname(): string {
  if (typeof __dirname !== 'undefined') {
    return path.dirname(__dirname);
  }
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore
  return path.dirname(path.dirname(fileURLToPath(import.meta.url)));
}

export async function sleep(delay: number): Promise<void> {
  await scheduler.wait(delay);
}

// Windows refuses to remove a file while a closing process still has it open. Retry the
// whole removal for about a second, because the retries of rm() multiply per directory level.
const REMOVE_ATTEMPTS = process.platform === 'win32' ? 10 : 1;
const REMOVE_RETRY_DELAY = 100;

function canRetryRemoval(err: unknown, attempt: number): boolean {
  const code = (err as NodeJS.ErrnoException).code ?? '';
  return attempt < REMOVE_ATTEMPTS && ['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(code);
}

export async function rimraf(filepath: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await rm(filepath, { force: true, recursive: true });
    } catch (err) {
      if (!canRetryRemoval(err, attempt)) throw err;
    }
    await sleep(REMOVE_RETRY_DELAY);
  }
}

export function rimrafSync(filepath: string): void {
  for (let attempt = 1; ; attempt++) {
    try {
      // Some releases of Node.js wait for retryDelay after every failure, also without retries.
      return rmSync(filepath, { force: true, recursive: true, retryDelay: 0 });
    } catch (err) {
      if (!canRetryRemoval(err, attempt)) throw err;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, REMOVE_RETRY_DELAY);
  }
}

export function getProperty(target: any, prop: PropertyKey): any {
  const member = target[prop];
  if (typeof member === 'function') {
    return member.bind(target);
  }
  return member;
}

export function getEggOptions(): { baseDir: string; framework?: string } {
  const options = {
    baseDir: process.env.EGG_BASE_DIR ?? process.cwd(),
    framework: process.env.EGG_FRAMEWORK,
  };
  return options;
}

// const hasOwnProperty = Object.prototype.hasOwnProperty;

// /**
//  * Merge the property descriptors of `src` into `dest`
//  *
//  * @param {object} dest Object to add descriptors to
//  * @param {object} src Object to clone descriptors from
//  * @param {boolean} [redefine=true] Redefine `dest` properties with `src` properties
//  * @return {object} Reference to dest
//  * @public
//  */

// function merge(dest, src, redefine) {
//   if (!dest) {
//     throw new TypeError('argument dest is required');
//   }

//   if (!src) {
//     throw new TypeError('argument src is required');
//   }

//   if (redefine === undefined) {
//     // Default to true
//     redefine = true;
//   }

//   Object.getOwnPropertyNames(src).forEach(function forEachOwnPropertyName(name) {
//     if (!redefine && hasOwnProperty.call(dest, name)) {
//       // Skip descriptor
//       return;
//     }

//     // Copy descriptor
//     const descriptor = Object.getOwnPropertyDescriptor(src, name);
//     Object.defineProperty(dest, name, descriptor);
//   });

//   return dest;
// }
