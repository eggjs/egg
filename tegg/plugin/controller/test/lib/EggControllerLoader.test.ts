import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { globFiles } from '@eggjs/loader-fs/glob';
import { ControllerMetadataUtil } from '@eggjs/tegg';
import { LoaderUtil } from '@eggjs/tegg-loader';
import { describe, it, expect } from 'vite-plus/test';

import { EggControllerLoader } from '../../src/lib/EggControllerLoader.ts';
import { getFixtures } from '../utils.ts';

describe('plugin/controller/test/lib/EggModuleLoader.test.ts', () => {
  it('keeps the MCP test entry out of Tegg module discovery', () => {
    const root = path.resolve(import.meta.dirname, '../..');
    const files = globFiles(LoaderUtil.filePattern(), { cwd: root, absolute: true });
    expect(files).toContain(fileURLToPath(import.meta.resolve('@eggjs/controller-plugin/lib/runtimeProtos')));
    expect(files).not.toContain(fileURLToPath(import.meta.resolve('@eggjs/controller-plugin/test/mcp')));
  });

  it('should work', async () => {
    const controllerDir = getFixtures('apps/controller-app/app/controller');
    const loader = new EggControllerLoader(controllerDir);
    const classes = await loader.load();

    expect(classes.length).toBe(10);
    const AppController = classes[0];
    const metadata = ControllerMetadataUtil.getControllerMetadata(AppController);
    expect(metadata).toBeDefined();
  });
});
