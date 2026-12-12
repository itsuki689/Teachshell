import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Repository } from '../electron/services/storage/repository.ts';
import { SettingsService, type SettingsKeyOptions } from '../electron/services/storage/settings.ts';

async function fixture(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-semesters-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const profile = path.join(root, 'app-data');
  await fs.mkdir(profile);
  return { root, profile, file: path.join(profile, 'desktop-settings.json') };
}
function settings(profile: string, portableRoot?: string) {
  const options = {
    crypto: {} as SettingsKeyOptions['crypto'],
    platform: process.platform,
    portableRoot,
  };
  return new SettingsService(profile, options).load();
}
async function initialize(root: string, course?: string) {
  const repo = await Repository.open(root, { create: true });
  try {
    if (course) await repo.createCourse({ name: course });
    return repo.root;
  } finally {
    await repo.close();
  }
}
const index = (root: string) => fs.readFile(path.join(root, 'library.json'));

test('legacy library is registered in place once, names stay separate from paths and credentials', async (t) => {
  const { profile, file } = await fixture(t);
  const root = await initialize(path.join(profile, 'Library'), '原有课程');
  const original = await index(root);
  await fs.writeFile(
    file,
    JSON.stringify({ libraryPath: root, model: 'saved', futureSetting: true }),
  );
  const service = await settings(profile);
  const [first] = await service.listSemesterLibraries(root);
  assert.equal(first.name, '默认学期');
  assert.equal(first.root, root);
  assert.equal(await service.semesterLibraryPath(first.id), root);
  const written = await fs.readFile(file);
  await service.setLibraryPath(root);
  assert.deepEqual(await fs.readFile(file), written);
  assert.deepEqual(
    await fs.readFile(file + '.bak'),
    Buffer.from(JSON.stringify({ libraryPath: root, model: 'saved', futureSetting: true })),
  );
  await service.renameSemesterLibrary(first.id, '  2026 秋  ');
  const [renamed] = service.knownSemesterLibraries();
  assert.deepEqual(renamed, { ...first, name: '2026 秋' });
  renamed.name = '篡改返回值';
  assert.equal(service.knownSemesterLibraries()[0].name, '2026 秋');
  const reopened = await settings(profile);
  assert.equal(reopened.knownSemesterLibraries()[0].id, first.id);
  assert.equal(reopened.libraryPath, root);
  assert.equal(reopened.ai().model, 'saved');
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).futureSetting, true);
  assert.ok(!JSON.stringify([reopened.view(), reopened.ai()]).includes(root));
  assert.deepEqual(await index(root), original);
});

test('new semester starts empty, switches by stable ID and forgetting a non-current entry retains all files', async (t) => {
  const { profile } = await fixture(t);
  const first = await initialize(path.join(profile, 'Library'), '上学期');
  const service = await settings(profile);
  await service.setLibraryPath(first, '秋');
  const next = await service.createSemesterDirectory('春');
  assert.equal(path.dirname(next), path.join(profile, 'Semesters'));
  assert.equal(await service.validateSemesterPath(next), next);
  await assert.rejects(service.setLibraryPath(next), /缺失/);
  assert.deepEqual(await fs.readdir(next), []);
  assert.equal(service.knownSemesterLibraries().length, 1);
  const repo = await Repository.open(next, { create: true });
  try {
    assert.deepEqual(repo.state.courses, []);
    await repo.createCourse({ name: '下学期' });
    await service.setLibraryPath(repo.root, '春');
  } finally {
    await repo.close();
    await service.releaseSemesterDirectory(next);
  }
  const [spring, fall] = service.knownSemesterLibraries();
  assert.equal(spring.id, path.basename(next));
  assert.deepEqual([spring.name, fall.name], ['春', '秋']);
  await assert.rejects(service.forgetSemesterLibrary(spring.id), /当前学期/);
  await assert.rejects(service.listSemesterLibraries(first), /已切换/);
  await service.setLibraryPath(await service.semesterLibraryPath(fall.id));
  assert.deepEqual(service.knownSemesterLibraries(), [fall, spring]);
  const retained = await index(next);
  await service.forgetSemesterLibrary(spring.id);
  await assert.rejects(service.semesterLibraryPath(spring.id), /找不到/);
  await assert.rejects(service.semesterLibraryPath(next), /找不到/);
  assert.deepEqual((await settings(profile)).knownSemesterLibraries(), [fall]);
  assert.deepEqual(await index(next), retained);
  assert.equal(JSON.parse(retained.toString()).courses[0].name, '下学期');
  assert.equal(JSON.parse((await index(first)).toString()).courses[0].name, '上学期');
});

test('automatically disambiguates folder names and rejects duplicate normalized names even during creation', async (t) => {
  const { profile, root } = await fixture(t);
  const a = await initialize(path.join(root, 'a', '学期'));
  const b = await initialize(path.join(root, 'b', '学期'));
  const service = await settings(profile);
  await service.setLibraryPath(a);
  await service.setLibraryPath(b);
  const [second, first] = service.knownSemesterLibraries();
  assert.deepEqual([second.name, first.name], ['学期 2', '学期']);
  await service.renameSemesterLibrary(first.id, 'Coursé');
  await assert.rejects(service.renameSemesterLibrary(second.id, ' COURSE\u0301 '), /已存在/);
  await assert.rejects(service.setLibraryPath(a, second.name), /已存在/);
  assert.equal(service.libraryPath, b);
  for (const name of ['', ' \n', '秋\n春', '期'.repeat(61)]) {
    await assert.rejects(service.createSemesterDirectory(name), /学期名称/);
  }
  const pending = service.createSemesterDirectory('Spring');
  await assert.rejects(service.createSemesterDirectory('spring'), /已存在/);
  const dir = await pending;
  await service.releaseSemesterDirectory(dir);
  await assert.rejects(fs.stat(dir), { code: 'ENOENT' });
  const retry = await service.createSemesterDirectory('Spring');
  await service.releaseSemesterDirectory(retry);
});

test('failed writes and late switch rollback preserve catalog order, prior path and unrelated settings', async (t) => {
  const { root, profile, file } = await fixture(t);
  const a = await initialize(path.join(root, 'a'));
  const b = await initialize(path.join(root, 'b'));
  const c = await initialize(path.join(root, 'c'));
  const service = await settings(profile);
  await service.setLibraryPath(a);
  await service.setLibraryPath(b);
  const before = service.knownSemesterLibraries();
  const bytes = await fs.readFile(file);
  const rename = fs.rename.bind(fs);
  const mock = t.mock.method(fs, 'rename', async (...[from, to]: Parameters<typeof fs.rename>) => {
    if (to === file) throw new Error('settings disk unavailable');
    return rename(from, to);
  });
  await assert.rejects(service.setLibraryPath(c, '新建失败'), /disk unavailable/);
  await assert.rejects(service.renameSemesterLibrary(before[1].id, '改名失败'), /disk unavailable/);
  await assert.rejects(service.forgetSemesterLibrary(before[1].id), /disk unavailable/);
  mock.mock.restore();
  assert.deepEqual(await fs.readFile(file), bytes);
  assert.deepEqual(service.knownSemesterLibraries(), before);
  const undo = await service.setLibraryPath(c);
  await service.update({ model: 'concurrent model' });
  await undo();
  const reopened = await settings(profile);
  assert.equal(reopened.libraryPath, b);
  assert.equal(reopened.ai().model, 'concurrent model');
  assert.deepEqual(reopened.knownSemesterLibraries(), before);
  const undoReorder = await service.setLibraryPath(a, '临时名称');
  await undoReorder();
  assert.deepEqual(service.knownSemesterLibraries(), before);
  const stale = await service.setLibraryPath(a);
  await service.setLibraryPath(c);
  await assert.rejects(stale(), /已变化/);
  assert.equal(service.libraryPath, c);
});

test('offline entries remain visible without probing or creating directories and can be forgotten', async (t) => {
  const { root, profile } = await fixture(t);
  const available = await initialize(path.join(root, 'available'));
  const unavailable = await initialize(path.join(root, 'drive'));
  const service = await settings(profile);
  await service.setLibraryPath(available);
  await service.setLibraryPath(unavailable);
  await fs.rename(unavailable, unavailable + '-offline');
  const restart = await settings(profile);
  const [first, second] = restart.knownSemesterLibraries();
  assert.deepEqual([first.root, second.root], [unavailable, available]);
  await assert.rejects(restart.semesterLibraryPath(first.id), /暂不可用/);
  await assert.rejects(fs.stat(unavailable), { code: 'ENOENT' });
  await restart.setLibraryPath(await restart.semesterLibraryPath(second.id));
  await fs.mkdir(unavailable);
  await assert.rejects(restart.semesterLibraryPath(first.id), /缺失/);
  assert.deepEqual(await fs.readdir(unavailable), []);
  await restart.forgetSemesterLibrary(first.id);
  assert.deepEqual(restart.knownSemesterLibraries(), [second]);
});

test('portable semester paths travel with the profile, while outside entries stay absolute', async (t) => {
  const { root } = await fixture(t);
  const original = path.join(root, 'portable');
  const moved = path.join(root, 'new portable');
  const profile = path.join(original, 'TeachshellData');
  const external = await initialize(path.join(root, 'external'));
  const service = await settings(profile, original);
  await service.setLibraryPath(external);
  const created = await service.createSemesterDirectory('内部');
  await service.setLibraryPath(await initialize(created));
  await service.update({ model: 'portable-model' });
  const saved = JSON.parse(await fs.readFile(path.join(profile, 'desktop-settings.json'), 'utf8'));
  assert.equal(
    saved.semesterLibraries[0].root,
    './TeachshellData/Semesters/' + path.basename(created),
  );
  assert.equal(saved.semesterLibraries[1].root, external);
  await fs.rename(original, moved);
  const reloaded = await settings(path.join(moved, 'TeachshellData'), moved);
  const [inside, outside] = reloaded.knownSemesterLibraries();
  assert.equal(await reloaded.semesterLibraryPath(inside.id), path.join(moved, saved.libraryPath));
  assert.equal(await reloaded.semesterLibraryPath(outside.id), external);
  assert.equal(reloaded.libraryPath, inside.root);
});

test('rejects nested paths, symlinked parents and replaced reservations without deleting data', async (t) => {
  const { root, profile } = await fixture(t);
  const parent = path.join(root, 'parent');
  const live = await initialize(path.join(parent, 'live'));
  const service = await settings(profile);
  await service.setLibraryPath(live);
  await assert.rejects(service.validateSemesterPath(parent), /嵌套/);
  await assert.rejects(service.validateSemesterPath(path.join(live, 'files', 'new'), true), /嵌套/);
  await assert.rejects(service.validateSemesterPath(profile), /应用数据/);
  const other = await initialize(path.join(root, 'outside'));
  const alias = path.join(profile, 'Semesters');
  await fs.symlink(other, alias, 'junction');
  await assert.rejects(service.createSemesterDirectory('新学期'), /符号链接/);
  await assert.rejects(service.validateSemesterPath(alias), /符号链接/);
  await fs.unlink(alias);
  const reserved = await service.createSemesterDirectory('新学期');
  await fs.rename(reserved, reserved + '-replaced');
  await fs.mkdir(reserved);
  await assert.rejects(service.validateSemesterPath(reserved), /替换/);
  await service.releaseSemesterDirectory(reserved);
  assert.deepEqual(await fs.readdir(reserved), []);
  const initialized = await service.createSemesterDirectory('重试');
  await initialize(initialized, '保留');
  const before = await index(initialized);
  await service.releaseSemesterDirectory(initialized);
  assert.deepEqual(await index(initialized), before);
  await assert.rejects(service.validateSemesterPath(path.join(initialized, 'files')), /嵌套/);
  await service.releaseSemesterDirectory(other);
  assert.ok(await index(other));
});

test('malformed or escaping catalog records cannot redirect a portable switch', async (t) => {
  const { root, profile, file } = await fixture(t);
  const good = { id: randomUUID(), name: '秋', root: './app-data/Library' };
  for (const records of [
    [{ ...good, root: './../escape' }],
    [{ ...good, id: 'invalid' }],
    [{ ...good, apiKey: 'not-a-catalog-field' }],
    [good, { ...good, id: randomUUID(), root: './other' }],
    [good, { id: randomUUID(), name: '春', root: './app-data/Library/files' }],
  ]) {
    const contents = JSON.stringify({ semesterLibraries: records });
    await fs.writeFile(file, contents);
    await assert.rejects(settings(profile, root), /学期|便携/);
    assert.equal(await fs.readFile(file, 'utf8'), contents);
  }
});
