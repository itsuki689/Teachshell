import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import {
  DataUpgradeService,
  startupLibraryPath,
} from '../electron/services/update/data-upgrade.ts';
import {
  compareVersions,
  parseRelease,
  ReleaseService,
  releaseBase,
} from '../electron/services/update/releases.ts';
import { Repository } from '../electron/services/storage/repository.ts';
import { inspectRestoreSource } from '../electron/services/storage/upgrade-backup.ts';

function release(version = '0.3.13') {
  return {
    tag_name: `v${version}`,
    html_url: `${releaseBase}/tag/v${version}`,
    draft: false,
    prerelease: false,
    assets: ['win-x64.exe', 'mac-arm64.dmg'].map((suffix) => ({
      name: `Teachshell-${version}-${suffix}`,
      size: 123,
      state: 'uploaded',
      digest: `sha256:${'a'.repeat(64)}`,
      browser_download_url: `${releaseBase}/download/v${version}/Teachshell-${version}-${suffix}`,
    })),
  };
}
async function fixture(t: any) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-upgrade-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const userData = path.join(root, 'app-data');
  await fs.mkdir(userData);
  const library = path.join(root, '旧资料库-é-🌊');
  const repo = await Repository.open(library, { create: true });
  await repo.createCourse({ name: '历史课程' });
  const courseID = repo.state.courses[0].id;
  const file = path.join(root, '保留.txt');
  await fs.writeFile(file, '旧版文件\0保留');
  await repo.importFiles([file], { courseID });
  await repo.close();
  await fs.writeFile(
    path.join(library, '.desktop-chat.json'),
    '{"version":1,"messages":[],"wire":[]}',
  );
  await fs.writeFile(
    path.join(userData, 'desktop-settings.json'),
    JSON.stringify({
      libraryPath: library,
      model: 'saved-model',
      encryptedKey: 'synthetic-encrypted-key',
    }),
  );
  return { root, userData, library, courseID };
}
async function open(service: DataUpgradeService, library: string) {
  await service.preflight(library);
  const repo = await Repository.open(library, {
    beforeLoad: (root, existing) => service.prepare(root, existing),
  });
  try {
    await service.complete();
  } catch (e) {
    await repo.close();
    throw e;
  }
  return repo;
}

test('release comparison is numeric; no downgrade, preview, other origin or Intel package', () => {
  assert.equal(compareVersions('0.3.12', '0.3.9'), 1);
  assert.equal(compareVersions('0.3.12', '0.3.12'), 0);
  assert.equal(parseRelease(release('0.3.9'), '0.3.12', 'win32', 'x64').available, false);
  assert.match(parseRelease(release(), '0.3.12', 'win32', 'x64').downloadURL!, /win-x64.exe$/);
  assert.match(parseRelease(release(), '0.3.12', 'darwin', 'arm64').downloadURL!, /mac-arm64.dmg$/);
  assert.equal(parseRelease(release(), '0.3.12', 'darwin', 'x64').downloadURL, undefined);
  assert.equal(parseRelease(release(), '0.3.12', 'linux', 'x64').downloadURL, undefined);
  for (const bad of ['../1.2.3', '1.2.3-rc', '01.2.3', '99999999999999999999.1.1'])
    assert.throws(() => compareVersions(bad, '0.3.12'));
  for (const mutate of [
    (r: any) => (r.draft = true),
    (r: any) => (r.prerelease = true),
    (r: any) => (r.html_url = 'https://evil.example'),
    (r: any) => (r.assets[0].browser_download_url = 'https://evil.example/file.exe'),
    (r: any) => (r.assets[0].digest = ''),
    (r: any) => (r.assets[0].size = -1),
    (r: any) => r.assets.push(r.assets[0]),
    (r: any) => (r.assets = []),
  ]) {
    const data = release();
    mutate(data);
    assert.throws(() => parseRelease(data, '0.3.12', 'win32', 'x64'));
  }
});

test('rebranded updater accepts old names and byte-identical aliases only', () => {
  const legacy = release();
  for (const asset of legacy.assets) {
    asset.name = asset.name.replace('Teachshell-', 'Techshell-');
    asset.browser_download_url = asset.browser_download_url.replace('/Teachshell-', '/Techshell-');
  }
  assert.match(parseRelease(legacy, '0.3.12', 'win32', 'x64').fileName!, /^Techshell-/);
  const ambiguous = release();
  ambiguous.assets.push(...legacy.assets);
  assert.match(parseRelease(ambiguous, '0.3.12', 'win32', 'x64').fileName!, /^Teachshell-/);
  ambiguous.assets[2].digest = `sha256:${'b'.repeat(64)}`;
  assert.throws(() => parseRelease(ambiguous, '0.3.12', 'win32', 'x64'), /不一致/);
});

test('manual checks coalesce; offline errors clear stale download proposals and allow retry', async () => {
  let calls = 0,
    fail = false,
    resolve!: () => void;
  const gate = new Promise<void>((r) => {
    resolve = r;
  });
  const service = new ReleaseService({
    version: '0.3.12',
    platform: 'win32',
    arch: 'x64',
    fetch: (async (url, options) => {
      calls++;
      assert.equal(
        String(url),
        'https://api.github.com/repos/itsuki689/Teachshell/releases/latest',
      );
      assert.equal(options?.redirect, 'error');
      assert.ok(options?.signal);
      await gate;
      if (fail) throw new Error('offline');
      return Response.json(release());
    }) as typeof fetch,
  });
  assert.equal(calls, 0);
  assert.throws(() => service.download());
  const one = service.check(),
    two = service.check();
  assert.equal(one, two);
  resolve();
  await one;
  assert.equal(calls, 1);
  assert.ok(service.download().available);
  fail = true;
  await assert.rejects(service.check(), /offline/);
  assert.throws(() => service.download());
  fail = false;
  await service.check();
  assert.equal(calls, 3);
});

test('oversized response and HTTP rate limit never offer an installer', async () => {
  for (const response of [
    new Response('rate limit', { status: 403 }),
    new Response('x'.repeat(1_000_001)),
  ]) {
    const service = new ReleaseService({
      version: '0.3.12',
      platform: 'win32',
      arch: 'x64',
      fetch: (async () => response) as typeof fetch,
    });
    await assert.rejects(service.check());
    assert.throws(() => service.download());
  }
});

test('first upgraded launch preserves library, files, chat and settings; restart does not duplicate backup', async (t) => {
  const { userData, library } = await fixture(t);
  const before = await fs.readFile(path.join(library, 'library.json'));
  const service = new DataUpgradeService(userData, '0.3.13');
  let repo = await open(service, library);
  const backup = service.view()!.backupPath!;
  assert.equal(service.view()!.state, 'upgraded');
  assert.deepEqual(await fs.readFile(path.join(backup, 'Library/library.json')), before);
  assert.deepEqual(
    await fs.readFile(path.join(backup, 'Settings/desktop-settings.json')),
    await fs.readFile(path.join(userData, 'desktop-settings.json')),
  );
  assert.equal(
    await fs.readFile(path.join(backup, 'Library/.desktop-chat.json'), 'utf8'),
    '{"version":1,"messages":[],"wire":[]}',
  );
  assert.equal(
    await fs.readFile(path.join(backup, 'Library', repo.state.materials[0].storedPath), 'utf8'),
    '旧版文件\0保留',
  );
  assert.equal(
    (await fs.readdir(path.join(backup, 'Library'))).includes('.desktop-writer.lock'),
    false,
  );
  await repo.close();
  const next = new DataUpgradeService(userData, '0.3.13');
  repo = await open(next, library);
  assert.equal(next.view()!.state, 'reused');
  assert.equal(next.view()!.backupPath, backup);
  assert.equal((await fs.readdir(path.join(userData, 'UpgradeBackups'))).length, 1);
  await repo.close();
  const newer = new DataUpgradeService(userData, '0.3.14');
  repo = await open(newer, library);
  assert.equal(newer.view()!.previousVersion, '0.3.13');
  assert.equal((await fs.readdir(path.join(userData, 'UpgradeBackups'))).length, 2);
  await repo.close();
  await assert.rejects(open(new DataUpgradeService(userData, '0.3.12'), library), /相同或更新版本/);
});

test('legacy schema migration snapshots original paths and bytes before moving files', async (t) => {
  const { userData, library } = await fixture(t);
  const state = JSON.parse(await fs.readFile(path.join(library, 'library.json'), 'utf8'));
  const original = state.materials[0].storedPath,
    legacy = 'files/legacy.txt';
  await fs.rename(path.join(library, original), path.join(library, legacy));
  state.materials[0].storedPath = legacy;
  state.schemaVersion = 6;
  await fs.writeFile(path.join(library, 'library.json'), JSON.stringify(state));
  const service = new DataUpgradeService(userData, '0.3.13');
  const repo = await open(service, library);
  assert.equal(repo.state.schemaVersion, 9);
  const backup = service.view()!.backupPath!;
  assert.equal(
    JSON.parse(await fs.readFile(path.join(backup, 'Library/library.json'), 'utf8')).schemaVersion,
    6,
  );
  assert.equal(await fs.readFile(path.join(backup, 'Library', legacy), 'utf8'), '旧版文件\0保留');
  assert.equal(
    await fs.readFile(await repo.resolveMaterial(repo.state.materials[0].id), 'utf8'),
    '旧版文件\0保留',
  );
  await repo.close();
});

test('missing configured disk, missing index and partial default data never create an empty library', async (t) => {
  const { root, userData, library } = await fixture(t);
  const missing = path.join(root, 'offline-disk');
  await assert.rejects(startupLibraryPath(userData, missing), /不会创建空库/);
  assert.equal(
    await fs.stat(missing).then(
      () => true,
      () => false,
    ),
    false,
  );
  await fs.rename(path.join(library, 'library.json'), path.join(library, 'library.json.bak'));
  await assert.rejects(startupLibraryPath(userData, library), /索引缺失/);
  assert.equal(await startupLibraryPath(userData), path.join(userData, 'Library'));
  await fs.mkdir(path.join(userData, 'Library'));
  await fs.writeFile(path.join(userData, 'Library/orphan.txt'), 'keep');
  await assert.rejects(startupLibraryPath(userData), /索引缺失/);
});

test('failed backup and malformed ledger leave index unchanged and release writer lock', async (t) => {
  const { userData, library } = await fixture(t);
  const before = await fs.readFile(path.join(library, 'library.json'));
  await fs.writeFile(path.join(userData, 'UpgradeBackups'), 'occupied');
  await assert.rejects(open(new DataUpgradeService(userData, '0.3.13'), library));
  assert.deepEqual(await fs.readFile(path.join(library, 'library.json')), before);
  await fs.unlink(path.join(userData, 'UpgradeBackups'));
  await fs.writeFile(path.join(userData, 'data-upgrades.json'), '{broken');
  await assert.rejects(open(new DataUpgradeService(userData, '0.3.13'), library), /升级记录/);
  assert.deepEqual(await fs.readFile(path.join(library, 'library.json')), before);
  const repo = await Repository.open(library);
  await repo.close();
});

test('missing managed files and orphan files are preserved as-is in an upgrade snapshot', async (t) => {
  const { userData, library } = await fixture(t);
  const original = await fs.readFile(path.join(library, 'library.json'), 'utf8');
  const state = JSON.parse(original);
  await fs.unlink(path.join(library, state.materials[0].storedPath));
  await fs.writeFile(path.join(library, 'orphan.bin'), 'retain');
  const service = new DataUpgradeService(userData, '0.3.13');
  const repo = await open(service, library);
  assert.equal(repo.state.materials[0].isMissing, true);
  const backup = path.join(service.view()!.backupPath!, 'Library');
  assert.equal(await fs.readFile(path.join(backup, 'orphan.bin'), 'utf8'), 'retain');
  assert.equal(await fs.readFile(path.join(backup, 'library.json'), 'utf8'), original);
  const confirmed = await inspectRestoreSource(backup);
  assert.deepEqual(confirmed.integrity?.missingMaterialIDs, [state.materials[0].id]);
  await repo.createCourse({ name: '后来课程' });
  const restored = await repo.restoreBackup(confirmed);
  assert.equal(restored.state.courses.length, 1);
  assert.equal(restored.state.materials[0].id, state.materials[0].id);
  assert.equal(restored.state.materials[0].isMissing, true);
  assert.equal(await fs.readFile(path.join(backup, 'library.json'), 'utf8'), original);
  await repo.close();
  const reopened = await Repository.open(library);
  t.after(() => reopened.close());
  assert.equal(reopened.state.materials[0].isMissing, true);
});

test('read-only materials are backed up, restored and flushed without changing permissions', async (t) => {
  const { userData, library } = await fixture(t);
  const state = JSON.parse(await fs.readFile(path.join(library, 'library.json'), 'utf8'));
  const relative = state.materials[0].storedPath;
  const source = path.join(library, relative);
  const homework = path.join(path.dirname(path.dirname(relative)), '作业', '已提交.txt');
  await fs.copyFile(source, path.join(library, homework));
  await fs.chmod(path.join(library, homework), 0o444);
  await fs.chmod(source, 0o444);
  const mode = (await fs.stat(source)).mode;
  const bytes = await fs.readFile(source);
  const service = new DataUpgradeService(userData, '0.3.13');
  const downloaded = await service.backup(library, '0.3.12', '0.3.13');
  const repo = await open(service, library);
  t.after(() => repo.close());
  const backup = path.join(service.view()!.backupPath!, 'Library');
  const check = async (file: string) => {
    assert.equal((await fs.stat(file)).mode, mode);
    assert.deepEqual(await fs.readFile(file), bytes);
  };
  for (const root of [library, backup, path.join(downloaded, 'Library')]) {
    await check(path.join(root, relative));
    await check(path.join(root, homework));
  }
  await repo.restoreBackup(backup);
  await repo.close();
  const reopened = await Repository.open(library);
  t.after(() => reopened.close());
  await check(source);
  await check(path.join(library, homework));
  await check(path.join(backup, relative));
});

test('upgrade restore distinguishes prior missing records from later loss, replacement or index damage', async (t) => {
  const { root, userData, library } = await fixture(t);
  const other = path.join(root, '第二份.txt');
  await fs.writeFile(other, 'retained');
  const initial = await Repository.open(library);
  await initial.importFiles([other]);
  const [missing, kept] = initial.state.materials;
  await initial.close();
  await fs.unlink(path.join(library, missing.storedPath));
  const service = new DataUpgradeService(userData, '0.3.13');
  const repo = await open(service, library);
  t.after(() => repo.close());
  const backup = path.join(service.view()!.backupPath!, 'Library');
  const prior = await inspectRestoreSource(backup);
  assert.deepEqual(prior.integrity?.missingMaterialIDs, [missing.id]);
  const live = await fs.readFile(path.join(library, 'library.json'));
  const file = path.join(backup, kept.storedPath);
  await fs.unlink(file);
  await assert.rejects(repo.restoreBackup(backup), /缺失或损坏/);
  await fs.writeFile(file, 'replaced');
  await assert.rejects(repo.restoreBackup(backup), /缺失或损坏/);
  await fs.writeFile(file, 'retained');
  await fs.appendFile(path.join(backup, 'library.json'), ' ');
  await assert.rejects(repo.restoreBackup(backup), /缺失或损坏/);
  assert.deepEqual(await fs.readFile(path.join(library, 'library.json')), live);
  assert.equal(await fs.readFile(path.join(library, kept.storedPath), 'utf8'), 'retained');
  assert.ok(!(await fs.readdir(library)).includes('History'));
});

test('upgrade restore rejects a changed confirmation, damaged evidence and unverified legacy omissions', async (t) => {
  const { userData, library } = await fixture(t);
  const state = JSON.parse(await fs.readFile(path.join(library, 'library.json'), 'utf8'));
  await fs.unlink(path.join(library, state.materials[0].storedPath));
  const service = new DataUpgradeService(userData, '0.3.13');
  const repo = await open(service, library);
  t.after(() => repo.close());
  const backup = path.join(service.view()!.backupPath!, 'Library');
  const manifest = path.join(service.view()!.backupPath!, 'backup.json');
  const approved = await inspectRestoreSource(backup);
  const raw = JSON.parse(await fs.readFile(manifest, 'utf8'));
  raw.integrity.missingMaterialIDs = [];
  await fs.writeFile(manifest, JSON.stringify(raw));
  await assert.rejects(repo.restoreBackup(approved), /重新确认/);
  await assert.rejects(repo.restoreBackup(backup), /缺失或损坏/);
  await fs.writeFile(manifest, JSON.stringify({ format: 2, complete: false }));
  await assert.rejects(repo.restoreBackup(backup), /未完成或清单无效/);
  await fs.writeFile(manifest, JSON.stringify({ format: 1, complete: true }));
  await assert.rejects(repo.restoreBackup(backup), /引用文件缺失/);
  await fs.unlink(manifest);
  await assert.rejects(repo.restoreBackup(backup), /引用文件缺失/);
  await repo.createCourse({ name: '还原失败仍可写入' });
});

test('a material disappearing during backup cannot be recorded as a prior omission', async (t) => {
  const { userData, library } = await fixture(t);
  const index = await fs.readFile(path.join(library, 'library.json'));
  const material = JSON.parse(index.toString()).materials[0];
  const file = path.join(library, material.storedPath);
  const read = fs.readdir.bind(fs);
  let injected = false;
  const mock = t.mock.method(fs, 'readdir', async (dir, ...args) => {
    if (!injected && dir === path.dirname(file)) {
      injected = true;
      await fs.unlink(file);
    }
    return read(dir, ...args);
  });
  const service = new DataUpgradeService(userData, '0.3.13');
  await assert.rejects(open(service, library), /缺失文件发生变化/);
  mock.mock.restore();
  assert.ok(injected);
  assert.deepEqual(await fs.readdir(path.join(userData, 'UpgradeBackups')), []);
  assert.deepEqual(await fs.readFile(path.join(library, 'library.json')), index);
  assert.ok(!(await fs.readdir(userData)).includes('data-upgrades.json'));
});

test('native libraries are never opened or backed up implicitly', async (t) => {
  const { userData, library } = await fixture(t);
  await fs.unlink(path.join(library, '.teachshelf-electron.json'));
  const before = await fs.readFile(path.join(library, 'library.json'));
  await assert.rejects(open(new DataUpgradeService(userData, '0.3.13'), library), /复制导入/);
  assert.deepEqual(await fs.readFile(path.join(library, 'library.json')), before);
  assert.equal(
    await fs.stat(path.join(userData, 'UpgradeBackups')).then(
      () => true,
      () => false,
    ),
    false,
  );
});

test('new empty libraries record version without a backup; recursive destinations rejected', async (t) => {
  const { root, userData } = await fixture(t);
  const service = new DataUpgradeService(userData, '0.3.13');
  const library = path.join(root, 'new');
  const repo = await Repository.open(library, {
    create: true,
    beforeLoad: (r, exists) => service.prepare(r, exists),
  });
  await service.complete();
  await repo.close();
  assert.equal(service.view()!.state, 'new');
  assert.equal(service.view()!.backupPath, undefined);
  await assert.rejects(service.backup(root), /库内/);
  assert.equal(
    await fs.stat(path.join(userData, 'UpgradeBackups')).then(
      () => true,
      () => false,
    ),
    false,
  );
});

test('blocked incomplete migration does not stamp the new version as successful', async (t) => {
  const { userData, library } = await fixture(t);
  await fs.writeFile(path.join(library, '.physical-storage.json'), '{}');
  await assert.rejects(open(new DataUpgradeService(userData, '0.3.13'), library), /未完成/);
  assert.equal(
    await fs.stat(path.join(userData, 'data-upgrades.json')).then(
      () => true,
      () => false,
    ),
    false,
  );
});

test('a recorded newer version is rejected before pending transaction recovery can write', async (t) => {
  const { userData, library } = await fixture(t);
  const service = new DataUpgradeService(userData, '1.0.0');
  const repo = await open(service, library);
  await repo.close();
  const before = await fs.readFile(path.join(library, 'library.json'));
  await fs.writeFile(path.join(library, '.desktop-transaction.json'), '{pending}');
  await assert.rejects(open(new DataUpgradeService(userData, '0.3.12'), library), /相同或更新版本/);
  assert.deepEqual(await fs.readFile(path.join(library, 'library.json')), before);
  assert.equal(
    await fs.readFile(path.join(library, '.desktop-transaction.json'), 'utf8'),
    '{pending}',
  );
});

test(
  'symbolic links abort backup without following external files or leaving a complete copy',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { root, userData, library } = await fixture(t);
    const target = path.join(root, 'external.txt');
    await fs.writeFile(target, 'outside');
    await fs.symlink(target, path.join(library, 'link.txt'));
    const service = new DataUpgradeService(userData, '0.3.13');
    await assert.rejects(open(service, library), /符号链接/);
    assert.equal(await fs.readFile(target, 'utf8'), 'outside');
    assert.deepEqual(await fs.readdir(path.join(userData, 'UpgradeBackups')), []);
  },
);

test('installer identity is stable and uninstall keeps application data', () => {
  const metadata = createRequire(import.meta.url)('../package.json');
  assert.equal(metadata.build.appId, 'com.teachshell.desktop');
  assert.equal(metadata.name, 'teachshell-desktop');
  assert.equal(metadata.productName, 'Teachshell');
  assert.equal(metadata.build.productName, 'Teachshell');
  // Pin the previous appId-derived GUID so NSIS still locates old installations.
  const { UUID } = createRequire(import.meta.url)('builder-util-runtime');
  assert.equal(
    metadata.build.nsis.guid,
    UUID.v5('com.teachshelf.desktop', UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3')),
  );
  assert.equal(metadata.author.email, undefined);
  assert.equal(metadata.author.url, 'https://github.com/itsuki689/Teachshell/issues');
  assert.equal(metadata.build.nsis.deleteAppDataOnUninstall, false);
  assert.deepEqual(metadata.build.win.target, ['nsis', 'portable']);
  assert.equal(metadata.build.portable.unpackDirName, false);
  assert.equal(metadata.build.portable.requestExecutionLevel, 'user');
  assert.equal(
    metadata.build.portable.artifactName,
    '${productName}-${version}-win-${arch}-portable.${ext}',
  );
});
