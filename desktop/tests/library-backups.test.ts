import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { copyLibrary, Repository } from '../electron/services/storage/repository.ts';
import { copyVerifiedLibrary } from '../electron/services/update/data-upgrade.ts';
import { SettingsService, type SettingsKeyOptions } from '../electron/services/storage/settings.ts';
import {
  backupHistory,
  backupLibraries,
  backupName,
  prepareLibraryCopy,
  previewBackup,
  recordBackups,
} from '../electron/services/storage/library-backups.ts';

const check = () => {};
async function fixture(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-multi-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const destination = path.join(root, 'copies');
  await fs.mkdir(destination);
  const profile = path.join(root, 'profile');
  const settings = await new SettingsService(profile, {
    platform: process.platform,
    crypto: {} as SettingsKeyOptions['crypto'],
  }).load();
  const old = await Repository.open(path.join(root, 'semester'), { create: true });
  try {
    await old.createCourse({ name: '高等数学' });
    const courseID = old.state.courses[0].id;
    const file = path.join(root, 'notes.pdf');
    await fs.writeFile(file, 'exercises');
    await old.importFiles([file], { courseID });
    await fs.writeFile(path.join(old.root, 'files', 'project.txt'), 'submission');
    await settings.setLibraryPath(old.root);
  } finally {
    await old.close();
  }
  const first = settings.knownLibraries()[0];
  await settings.updateLibrary(first.id, '数学 / 秋季', 'semester');
  const repo = await Repository.open(path.join(root, 'library'), { create: true });
  t.after(() => repo.close());
  await repo.createCourse({ name: '独立课程' });
  await settings.setLibraryPath(repo.root);
  const [live, idle] = settings.knownLibraries();
  const backup = (ids = [live.id, idle.id], parent = destination) =>
    backupLibraries(ids, parent, repo, settings, check);
  return { root, destination, profile, repo, settings, live, idle, backup };
}

test('backup filenames are portable and include local time', () => {
  assert.equal(
    backupName('../科学:笔记', new Date(2026, 0, 3, 13, 2, 4)),
    'Teachshell-_科学_笔记-2026-01-03-130204',
  );
});

test('batch backs up chosen libraries independently, persists only dates and restores a new library without changing either original', async (t) => {
  const { repo, idle, live, settings, profile, backup } = await fixture(t);
  const original = await fs.readFile(path.join(idle.root, 'library.json'));
  const initial = repo.workspaceID;
  const results = await backup();
  const [, saved] = results;
  assert.ok(
    results.every((r) => !!r.path && !r.error),
    JSON.stringify(results),
  );
  assert.equal(repo.workspaceID, initial);
  assert.equal(settings.libraryPath, live.root);
  assert.deepEqual(await fs.readFile(path.join(idle.root, 'library.json')), original);
  assert.deepEqual(await backupHistory(profile), {});
  await recordBackups(profile, [idle.id]);
  assert.deepEqual(Object.keys(await backupHistory(profile)), [idle.id]);
  const { source, preview } = await previewBackup(saved.path!);
  assert.equal(preview.name, '数学 / 秋季');
  assert.equal(preview.kind, 'semester');
  assert.equal(preview.courses, 1);
  assert.equal(preview.materials, 1);
  assert.equal((await previewBackup(source.path)).preview.name, preview.name);
  const target = await settings.createLibraryDirectory('新副本', 'semester');
  await prepareLibraryCopy(source, target, settings, check);
  const restored = await Repository.open(target);
  try {
    await settings.setLibraryPath(target);
    assert.equal(settings.knownLibraries()[0].name, '新副本');
    assert.equal(settings.knownLibraries()[0].kind, 'semester');
    assert.equal(restored.state.courses[0].name, '高等数学');
    assert.equal(
      await fs.readFile(path.join(target, restored.state.materials[0].storedPath), 'utf8'),
      'exercises',
    );
    assert.equal(
      await fs.readFile(path.join(target, 'files', 'project.txt'), 'utf8'),
      'submission',
    );
  } finally {
    await restored.close();
  }
  assert.equal(repo.state.courses[0].name, '独立课程');
  assert.deepEqual(await fs.readFile(path.join(idle.root, 'library.json')), original);
  assert.deepEqual(await fs.readFile(path.join(source.path, 'library.json')), original);
});

test('offline, locked or unsettled targets fail individually and leave no incomplete snapshot or dangling lease', async (t) => {
  const { repo, idle, backup, destination } = await fixture(t);
  const locked = await Repository.open(idle.root);
  try {
    const [ok, bad] = await backup();
    assert.ok(ok.path);
    assert.match(bad.error!, /使用/);
    assert.equal((await fs.readdir(destination)).length, 1);
  } finally {
    await locked.close();
  }
  const journal = path.join(idle.root, '.desktop-transaction.json');
  await fs.writeFile(journal, 'invalid');
  const [failed] = await backup([idle.id]);
  assert.match(failed.error!, /未完成事务/);
  assert.equal(await fs.readFile(journal, 'utf8'), 'invalid');
  await fs.unlink(journal);
  assert.ok(!(await fs.readdir(idle.root)).includes('.desktop-writer.lock'));
  await fs.rename(idle.root, idle.root + '-offline');
  const [again, offline] = await backup();
  assert.ok(again.path);
  assert.match(offline.error!, /不可用/);
  await assert.rejects(fs.stat(idle.root), { code: 'ENOENT' });
  assert.equal((await fs.readdir(destination)).length, 2);
  await repo.createCourse({ name: '当前库仍可用' });
});

test('unregistered IDs, duplicate selection and nested destinations cannot produce a backup', async (t) => {
  const { repo, live, idle, backup, destination } = await fixture(t);
  for (const ids of [[randomUUID()], [live.id, live.id], []])
    await assert.rejects(backup(ids), /重新选择/);
  const [result] = await backup([idle.id], path.join(repo.root, 'files'));
  assert.match(result.error!, /嵌套/);
  assert.deepEqual(await fs.readdir(destination), []);
});

test('new copy rejects altered homework, old manifests and stale workspace after copying, leaving the reservation empty', async (t) => {
  const { repo, idle, settings, backup } = await fixture(t);
  const [result] = await backup([idle.id]);
  const { source } = await previewBackup(result.path!);
  const target = await settings.createLibraryDirectory('待还原', 'general');
  const file = path.join(source.path, 'files/project.txt');
  await fs.writeFile(file, 'changed');
  await assert.rejects(prepareLibraryCopy(source, target, settings, check), /变化|损坏/);
  await assert.rejects(repo.restoreBackup(source), /变化|损坏/);
  assert.deepEqual(await fs.readdir(target), []);
  await fs.writeFile(file, 'submission');
  await assert.rejects(
    prepareLibraryCopy(source, target, settings, () => {
      throw new Error('已切换');
    }),
    /已切换/,
  );
  assert.deepEqual(await fs.readdir(target), []);
  await fs.appendFile(path.join(result.path!, 'backup.json'), ' ');
  await assert.rejects(prepareLibraryCopy(source, target, settings, check), /变化/);
  assert.deepEqual(await fs.readdir(target), []);
  await settings.releaseLibraryDirectory(target);
  await assert.rejects(fs.stat(target), { code: 'ENOENT' });
  assert.equal(repo.state.courses[0].name, '独立课程');
});

test('legacy backup preview binds the actual index and rejects tampering', async (t) => {
  const { idle, settings } = await fixture(t);
  const { source } = await previewBackup(idle.root);
  await fs.appendFile(path.join(idle.root, 'library.json'), ' ');
  const target = await settings.createLibraryDirectory('测试副本', 'general');
  await assert.rejects(prepareLibraryCopy(source, target, settings, check), /索引已变化/);
  assert.deepEqual(await fs.readdir(target), []);
  await settings.releaseLibraryDirectory(target);
});

test('a malformed legacy chat cannot activate a new copy and leaves the reserved directory empty', async (t) => {
  const { idle, settings } = await fixture(t);
  await fs.writeFile(path.join(idle.root, '.desktop-chat.json'), 'broken');
  const { source } = await previewBackup(idle.root);
  const target = await settings.createLibraryDirectory('聊天验证', 'general');
  await assert.rejects(prepareLibraryCopy(source, target, settings, check), /聊天历史损坏/);
  assert.deepEqual(await fs.readdir(target), []);
  await settings.releaseLibraryDirectory(target);
});

test('batch does not mark an unrestorable chat as a success or stop other libraries', async (t) => {
  const { idle, destination, backup } = await fixture(t);
  await fs.writeFile(path.join(idle.root, '.desktop-chat.json'), 'broken');
  const [ok, bad] = await backup();
  assert.ok(ok.path);
  assert.match(bad.error!, /聊天历史损坏/);
  assert.deepEqual(await fs.readdir(destination), [path.basename(ok.path!)]);
});

test('browsing a backup on macOS or Windows does not invalidate its content digest', async (t) => {
  const { idle, settings, backup } = await fixture(t);
  await fs.writeFile(path.join(idle.root, 'files', '.DS_Store'), 'first');
  const [result] = await backup([idle.id]);
  const { source } = await previewBackup(result.path!);
  await fs.writeFile(path.join(source.path, 'files', '.DS_Store'), 'updated');
  await fs.writeFile(path.join(source.path, 'files', 'Thumbs.db'), 'new');
  const target = await settings.createLibraryDirectory('浏览后的副本', 'general');
  await prepareLibraryCopy(source, target, settings, check);
  assert.equal(await fs.readFile(path.join(target, 'files', 'project.txt'), 'utf8'), 'submission');
});

test('a missing item in an inactive library is preserved as missing without touching the original index', async (t) => {
  const { idle, settings, backup } = await fixture(t);
  const raw = await fs.readFile(path.join(idle.root, 'library.json'), 'utf8');
  const material = JSON.parse(raw).materials[0];
  await fs.unlink(path.join(idle.root, material.storedPath));
  const [saved] = await backup([idle.id]);
  assert.equal(saved.missing, 1);
  const { source, preview } = await previewBackup(saved.path!);
  assert.equal(preview.missing, 1);
  const target = await settings.createLibraryDirectory('还原缺件', 'general');
  await prepareLibraryCopy(source, target, settings, check);
  const restored = JSON.parse(await fs.readFile(path.join(target, 'library.json'), 'utf8'));
  assert.equal(restored.materials[0].id, material.id);
  assert.equal(restored.materials[0].isMissing, true);
  assert.equal(await fs.readFile(path.join(idle.root, 'library.json'), 'utf8'), raw);
});

test('an interrupted snapshot is never accepted as a legacy library before its manifest commits', async (t) => {
  const { idle, repo, destination } = await fixture(t);
  const snapshot = path.join(destination, 'incomplete');
  await fs.mkdir(snapshot);
  // Model process death between copying the bytes and finalizing the manifest.
  // Legacy imports may lack a manifest, so the unfinished state must be explicit.
  const { copy } = await copyVerifiedLibrary(idle.root, snapshot);
  assert.equal(
    JSON.parse(await fs.readFile(path.join(snapshot, 'backup.json'), 'utf8')).complete,
    false,
  );
  await assert.rejects(previewBackup(snapshot), /未完成/);
  await assert.rejects(previewBackup(copy), /未完成/);
  await assert.rejects(repo.restoreBackup(copy), /未完成/);
  await assert.rejects(Repository.open(copy), /未完成/);
  const target = path.join(destination, 'blocked-import');
  await assert.rejects(copyLibrary(copy, target), /未完成/);
  await assert.rejects(fs.stat(target), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(copy, '.desktop-writer.lock')), { code: 'ENOENT' });
  // Unrelated sibling files must not break a regular local workspace.
  await fs.writeFile(path.join(snapshot, 'backup.json'), JSON.stringify({ unrelated: true }));
  const ordinary = await Repository.open(copy);
  await ordinary.close();
  const lstat = fs.lstat.bind(fs);
  const denied = t.mock.method(fs, 'lstat', async (file, ...args) => {
    if (file === path.join(snapshot, 'backup.json'))
      throw Object.assign(new Error('private'), { code: 'EACCES' });
    return lstat(file, ...args);
  });
  await copyLibrary(copy, target);
  denied.mock.restore();
  assert.equal(repo.state.courses[0].name, '独立课程');
});
