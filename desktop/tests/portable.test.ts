import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  portableDirectory,
  storePortablePath,
  resolvePortablePath,
} from '../electron/services/storage/portable.ts';
import { SettingsService } from '../electron/services/storage/settings.ts';
import {
  DataUpgradeService,
  startupLibraryPath,
} from '../electron/services/update/data-upgrade.ts';
import { Repository } from '../electron/services/storage/repository.ts';
import { parseRelease, ReleaseService, releaseBase } from '../electron/services/update/releases.ts';

test('only packaged Windows launcher enables portable storage; isolated tests take precedence', () => {
  const env = { PORTABLE_EXECUTABLE_DIR: 'D:\\课程 资料\\Teachshell' };
  assert.equal(portableDirectory('win32', true, env), env.PORTABLE_EXECUTABLE_DIR);
  assert.equal(portableDirectory('win32', true, {}), undefined);
  assert.equal(portableDirectory('win32', false, env), undefined);
  assert.equal(portableDirectory('darwin', true, env), undefined);
  assert.equal(
    portableDirectory('win32', true, { ...env, TEACHSHELF_TEST_ROOT: 'test' }),
    undefined,
  );
  assert.throws(() => portableDirectory('win32', true, { PORTABLE_EXECUTABLE_DIR: '..' }));
  assert.throws(() => portableDirectory('win32', true, { PORTABLE_EXECUTABLE_DIR: '' }));
});

test('relative portable paths reject escaping; installed and external library paths stay unchanged', () => {
  const root = path.resolve('portable');
  const internal = path.join(root, '自选资料库');
  const external = path.resolve('external');
  assert.equal(storePortablePath(internal, root), './自选资料库');
  assert.equal(resolvePortablePath('./自选资料库', root), internal);
  assert.equal(storePortablePath(external, root), external);
  assert.equal(resolvePortablePath(external, root), external);
  assert.equal(storePortablePath(internal), internal);
  assert.throws(() => resolvePortablePath('./../outside', root));
});

test('moving a portable folder retains settings, managed files and downgrade/backup history', async (t) => {
  const scratch = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-portable-')),
  );
  t.after(() => fs.rm(scratch, { recursive: true, force: true }));
  const original = path.join(scratch, '移动前');
  const moved = path.join(scratch, '移动后 空格');
  const data = path.join(original, 'TeachshellData');
  const options = { platform: process.platform, crypto: {} as any, portableRoot: original };
  const settings = await new SettingsService(data, options).load();
  const library = await startupLibraryPath(data);
  const upgrades = new DataUpgradeService(data, '0.3.24', original);
  const repo = await Repository.open(library, {
    create: true,
    beforeLoad: (root, existing) => upgrades.prepare(root, existing),
  });
  await upgrades.complete();
  await settings.setLibraryPath(repo.root);
  await settings.update({ theme: 'dark', model: 'portable-model' });
  await repo.createCourse({ name: '便携课程' });
  const source = path.join(scratch, '课件.txt');
  await fs.writeFile(source, '便携资料内容');
  await repo.importFiles([source], { courseID: repo.state.courses[0].id, copy: true });
  const stored = repo.state.materials[0].storedPath;
  await repo.close();
  // A version transition also exercises the retained backup pointer after moving.
  const next = new DataUpgradeService(data, '0.3.25', original);
  const opened = await Repository.open(library, {
    beforeLoad: (root, existing) => next.prepare(root, existing),
  });
  await next.complete();
  await opened.close();
  await fs.rename(original, moved);
  const movedData = path.join(moved, 'TeachshellData');
  const restored = await new SettingsService(movedData, { ...options, portableRoot: moved }).load();
  assert.equal(restored.libraryPath, path.join(movedData, 'Library'));
  assert.equal(restored.view().theme, 'dark');
  assert.equal(restored.ai().model, 'portable-model');
  assert.equal(await fs.readFile(path.join(restored.libraryPath!, stored), 'utf8'), '便携资料内容');
  const older = new DataUpgradeService(movedData, '0.3.24', moved);
  await assert.rejects(older.preflight(restored.libraryPath!), /相同或更新版本/);
  const same = new DataUpgradeService(movedData, '0.3.25', moved);
  await same.preflight(restored.libraryPath!);
  await same.prepare(restored.libraryPath!, true);
  assert.equal(same.view()?.state, 'reused');
  assert.ok(same.view()?.backupPath?.startsWith(moved + path.sep));
  await fs.access(path.join(same.view()!.backupPath!, 'Library/library.json'));
  await fs.rename(restored.libraryPath!, restored.libraryPath! + '-offline');
  await assert.rejects(startupLibraryPath(movedData, restored.libraryPath), /暂不可用/);
});

test('portable updates require their own verified asset and never fall back to the installer', async () => {
  const asset = (suffix: string) => ({
    name: 'Teachshell-0.3.25-win-x64' + suffix + '.exe',
    size: 123,
    state: 'uploaded',
    digest: 'sha256:' + 'a'.repeat(64),
    browser_download_url: `${releaseBase}/download/v0.3.25/Teachshell-0.3.25-win-x64${suffix}.exe`,
  });
  const release = {
    tag_name: 'v0.3.25',
    html_url: `${releaseBase}/tag/v0.3.25`,
    draft: false,
    prerelease: false,
    assets: [asset(''), asset('-portable')],
  };
  const service = new ReleaseService({
    version: '0.3.24',
    platform: 'win32',
    arch: 'x64',
    portable: true,
    fetch: (async () => Response.json(release)) as typeof fetch,
  });
  assert.match((await service.check()).downloadURL!, /-portable\.exe$/);
  assert.match(service.download().fileName!, /-portable\.exe$/);
  assert.match(parseRelease(release, '0.3.24', 'win32', 'x64').downloadURL!, /win-x64\.exe$/);
  release.assets.pop();
  assert.throws(() => parseRelease(release, '0.3.24', 'win32', 'x64', true), /缺少唯一/);
});
