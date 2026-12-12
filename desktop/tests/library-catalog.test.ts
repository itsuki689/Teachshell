import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Repository } from '../electron/services/storage/repository.ts';
import { SettingsService, type SettingsKeyOptions } from '../electron/services/storage/settings.ts';

async function fixture(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-libraries-')));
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
  const [first] = await service.listLibraries(root);
  assert.equal(first.name, '默认资料库');
  assert.equal(first.kind, 'general');
  assert.equal(first.root, root);
  assert.equal(await service.resolveLibraryPath(first.id), root);
  const written = await fs.readFile(file);
  await service.setLibraryPath(root);
  assert.deepEqual(await fs.readFile(file), written);
  assert.deepEqual(
    await fs.readFile(file + '.bak'),
    Buffer.from(JSON.stringify({ libraryPath: root, model: 'saved', futureSetting: true })),
  );
  await service.updateLibrary(first.id, '  2026 秋  ', 'semester');
  const [renamed] = service.knownLibraries();
  assert.deepEqual(renamed, { ...first, name: '2026 秋', kind: 'semester' });
  renamed.name = '篡改返回值';
  assert.equal(service.knownLibraries()[0].name, '2026 秋');
  const reopened = await settings(profile);
  assert.equal(reopened.knownLibraries()[0].id, first.id);
  assert.equal(reopened.knownLibraries()[0].kind, 'semester');
  assert.equal(reopened.libraryPath, root);
  assert.equal(reopened.ai().model, 'saved');
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).futureSetting, true);
  assert.ok(!JSON.stringify([reopened.view(), reopened.ai()]).includes(root));
  assert.deepEqual(await index(root), original);
});

test('previous semester catalogs migrate after opening in place, preserve aliases and distinguish generated semesters from ordinary folders', async (t) => {
  const { root, profile, file } = await fixture(t);
  const active = await initialize(path.join(profile, 'Library'), '旧课程');
  const original = await index(active);
  const id = randomUUID();
  const managed = await initialize(path.join(profile, 'Semesters', id), '春季课程');
  const offline = path.join(root, 'offline');
  const previous = [
    { id: randomUUID(), name: '默认学期', root: active },
    { id, name: '2026 春季', root: managed },
    { id: randomUUID(), name: '默认资料库', root: offline },
  ];
  const previousBytes = JSON.stringify({
    libraryPath: active,
    semesterLibraries: previous,
    futureSetting: true,
  });
  await fs.writeFile(file, previousBytes);
  const service = await settings(profile);
  const expected = [
    { ...previous[0], kind: 'general', name: '默认资料库 2' },
    { ...previous[1], kind: 'semester' },
    { ...previous[2], kind: 'general' },
  ];
  assert.deepEqual(service.knownLibraries(), expected);
  assert.equal(await fs.readFile(file, 'utf8'), previousBytes);
  await service.setLibraryPath(active);
  assert.equal(await fs.readFile(file + '.bak', 'utf8'), previousBytes);
  const current = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.deepEqual(current.libraries, expected);
  assert.equal(current.semesterLibraries, undefined);
  assert.equal(current.futureSetting, true);
  assert.equal(current.libraryPath, active);
  const reloaded = await settings(profile);
  assert.deepEqual(reloaded.knownLibraries(), expected);
  assert.deepEqual(await index(active), original);
  await assert.rejects(fs.stat(offline), { code: 'ENOENT' });
  await reloaded.forgetLibrary(id);
  await reloaded.setLibraryPath(managed);
  assert.equal(reloaded.knownLibraries()[0].kind, 'semester');
});

test('general and semester libraries share a managed parent, and a kind-only edit changes neither identity nor files', async (t) => {
  const { profile, file } = await fixture(t);
  const service = await settings(profile);
  const general = await service.createLibraryDirectory('课程以外', 'general');
  await service.setLibraryPath(await initialize(general, '保留课程'));
  const [initial] = service.knownLibraries();
  assert.equal(initial.kind, 'general');
  const original = await index(general);
  const semester = await service.createLibraryDirectory('大一上', 'semester');
  await service.setLibraryPath(await initialize(semester));
  assert.equal(path.dirname(semester), path.join(profile, 'Libraries'));
  assert.equal(path.dirname(general), path.dirname(semester));
  const [term] = service.knownLibraries();
  assert.equal(term.kind, 'semester');
  await service.updateLibrary(initial.id, initial.name, 'semester');
  assert.equal(service.libraryPath, semester);
  await service.setLibraryPath(general);
  assert.deepEqual(service.knownLibraries(), [{ ...initial, kind: 'semester' }, term]);
  const reloaded = await settings(profile);
  assert.deepEqual(reloaded.knownLibraries(), service.knownLibraries());
  await reloaded.updateLibrary(initial.id, initial.name, 'general');
  assert.deepEqual((await settings(profile)).knownLibraries(), [initial, term]);
  assert.equal(reloaded.libraryPath, general);
  assert.deepEqual(await index(general), original);
  const bytes = await fs.readFile(file);
  await assert.rejects(reloaded.updateLibrary(initial.id, initial.name, 'invalid' as never));
  await assert.rejects(reloaded.createLibraryDirectory('错误类型', 'invalid' as never));
  assert.deepEqual(await fs.readFile(file), bytes);
});

test('portable migration retains user names and honors explicit kind edits even under the old Semesters directory', async (t) => {
  const { root, profile, file } = await fixture(t);
  const id = randomUUID();
  const oldRoot = await initialize(path.join(profile, 'Semesters', id), '课程');
  const otherRoot = await initialize(path.join(profile, 'Library'));
  const semester = { id, root: './app-data/Semesters/' + id, name: '旧版学期' };
  const ordinary = { id: randomUUID(), root: './app-data/Library', name: '自定义名称' };
  const legacy = { libraryPath: semester.root, semesterLibraries: [semester, ordinary] };
  await fs.writeFile(file, JSON.stringify(legacy));
  const service = await settings(profile, root);
  assert.deepEqual(await service.listLibraries(oldRoot), [
    { ...semester, kind: 'semester', root: oldRoot },
    { ...ordinary, kind: 'general', root: otherRoot },
  ]);
  const bytes = await index(oldRoot);
  await service.updateLibrary(id, semester.name, 'general');
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.deepEqual(saved.libraries, [
    { ...semester, kind: 'general' },
    { ...ordinary, kind: 'general' },
  ]);
  const reopened = await settings(profile, root);
  await reopened.setLibraryPath(otherRoot);
  await reopened.setLibraryPath(oldRoot);
  assert.equal(reopened.knownLibraries()[0].kind, 'general');
  assert.deepEqual(await index(oldRoot), bytes);
  await fs.writeFile(
    file,
    JSON.stringify({ semesterLibraries: [{ ...semester, root: './../escape' }] }),
  );
  await assert.rejects(settings(profile, root), /便携/);
});

test('new semester starts empty, switches by stable ID and forgetting a non-current entry retains all files', async (t) => {
  const { profile } = await fixture(t);
  const first = await initialize(path.join(profile, 'Library'), '上学期');
  const service = await settings(profile);
  await service.setLibraryPath(first, '秋');
  const next = await service.createLibraryDirectory('春', 'semester');
  assert.equal(path.dirname(next), path.join(profile, 'Libraries'));
  assert.equal(await service.validateLibraryPath(next), next);
  await assert.rejects(service.setLibraryPath(next), /缺失/);
  assert.deepEqual(await fs.readdir(next), []);
  assert.equal(service.knownLibraries().length, 1);
  const repo = await Repository.open(next, { create: true });
  try {
    assert.deepEqual(repo.state.courses, []);
    await repo.createCourse({ name: '下学期' });
    await service.setLibraryPath(repo.root, '春');
  } finally {
    await repo.close();
    await service.releaseLibraryDirectory(next);
  }
  const [spring, fall] = service.knownLibraries();
  assert.equal(spring.id, path.basename(next));
  assert.equal(spring.kind, 'semester');
  assert.deepEqual([spring.name, fall.name], ['春', '秋']);
  await assert.rejects(service.forgetLibrary(spring.id), /当前资料库/);
  await assert.rejects(service.listLibraries(first), /已切换/);
  await service.setLibraryPath(await service.resolveLibraryPath(fall.id));
  assert.deepEqual(service.knownLibraries(), [fall, spring]);
  const retained = await index(next);
  await service.forgetLibrary(spring.id);
  await assert.rejects(service.resolveLibraryPath(spring.id), /找不到/);
  await assert.rejects(service.resolveLibraryPath(next), /找不到/);
  assert.deepEqual((await settings(profile)).knownLibraries(), [fall]);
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
  const [second, first] = service.knownLibraries();
  assert.deepEqual([second.name, first.name], ['学期 2', '学期']);
  await service.updateLibrary(first.id, 'Coursé', 'general');
  await assert.rejects(service.updateLibrary(second.id, ' COURSE\u0301 ', 'semester'), /已存在/);
  await assert.rejects(service.setLibraryPath(a, second.name), /已存在/);
  assert.equal(service.libraryPath, b);
  for (const name of ['', ' \n', '秋\n春', '期'.repeat(61)]) {
    await assert.rejects(service.createLibraryDirectory(name, 'general'), /资料库名称/);
  }
  const pending = service.createLibraryDirectory('Spring', 'semester');
  await assert.rejects(service.createLibraryDirectory('spring', 'general'), /已存在/);
  const dir = await pending;
  await service.releaseLibraryDirectory(dir);
  await assert.rejects(fs.stat(dir), { code: 'ENOENT' });
  const retry = await service.createLibraryDirectory('Spring', 'general');
  await service.releaseLibraryDirectory(retry);
});

test('failed writes and late switch rollback preserve catalog order, prior path and unrelated settings', async (t) => {
  const { root, profile, file } = await fixture(t);
  const a = await initialize(path.join(root, 'a'));
  const b = await initialize(path.join(root, 'b'));
  const c = await initialize(path.join(root, 'c'));
  const service = await settings(profile);
  await service.setLibraryPath(a);
  await service.setLibraryPath(b);
  const before = service.knownLibraries();
  const bytes = await fs.readFile(file);
  const rename = fs.rename.bind(fs);
  const mock = t.mock.method(fs, 'rename', async (...[from, to]: Parameters<typeof fs.rename>) => {
    if (to === file) throw new Error('settings disk unavailable');
    return rename(from, to);
  });
  await assert.rejects(service.setLibraryPath(c, '新建失败'), /disk unavailable/);
  await assert.rejects(
    service.updateLibrary(before[1].id, '改名失败', 'semester'),
    /disk unavailable/,
  );
  await assert.rejects(service.forgetLibrary(before[1].id), /disk unavailable/);
  mock.mock.restore();
  assert.deepEqual(await fs.readFile(file), bytes);
  assert.deepEqual(service.knownLibraries(), before);
  const undo = await service.setLibraryPath(c);
  await service.update({ model: 'concurrent model' });
  await undo();
  const reopened = await settings(profile);
  assert.equal(reopened.libraryPath, b);
  assert.equal(reopened.ai().model, 'concurrent model');
  assert.deepEqual(reopened.knownLibraries(), before);
  const undoReorder = await service.setLibraryPath(a, '临时名称');
  await undoReorder();
  assert.deepEqual(service.knownLibraries(), before);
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
  const [first, second] = restart.knownLibraries();
  assert.deepEqual([first.root, second.root], [unavailable, available]);
  await assert.rejects(restart.resolveLibraryPath(first.id), /暂不可用/);
  await assert.rejects(fs.stat(unavailable), { code: 'ENOENT' });
  await restart.setLibraryPath(await restart.resolveLibraryPath(second.id));
  await fs.mkdir(unavailable);
  await assert.rejects(restart.resolveLibraryPath(first.id), /缺失/);
  assert.deepEqual(await fs.readdir(unavailable), []);
  await restart.forgetLibrary(first.id);
  assert.deepEqual(restart.knownLibraries(), [second]);
});

test('portable semester paths travel with the profile, while outside entries stay absolute', async (t) => {
  const { root } = await fixture(t);
  const original = path.join(root, 'portable');
  const moved = path.join(root, 'new portable');
  const profile = path.join(original, 'TeachshellData');
  const external = await initialize(path.join(root, 'external'));
  const service = await settings(profile, original);
  await service.setLibraryPath(external);
  const created = await service.createLibraryDirectory('内部', 'semester');
  await service.setLibraryPath(await initialize(created));
  await service.update({ model: 'portable-model' });
  const saved = JSON.parse(await fs.readFile(path.join(profile, 'desktop-settings.json'), 'utf8'));
  assert.equal(saved.libraries[0].root, './TeachshellData/Libraries/' + path.basename(created));
  assert.equal(saved.libraries[1].root, external);
  await fs.rename(original, moved);
  const reloaded = await settings(path.join(moved, 'TeachshellData'), moved);
  const [inside, outside] = reloaded.knownLibraries();
  assert.equal(inside.kind, 'semester');
  assert.equal(outside.kind, 'general');
  assert.equal(await reloaded.resolveLibraryPath(inside.id), path.join(moved, saved.libraryPath));
  assert.equal(await reloaded.resolveLibraryPath(outside.id), external);
  assert.equal(reloaded.libraryPath, inside.root);
});

test('rejects nested paths, symlinked parents and replaced reservations without deleting data', async (t) => {
  const { root, profile } = await fixture(t);
  const parent = path.join(root, 'parent');
  const live = await initialize(path.join(parent, 'live'));
  const service = await settings(profile);
  await service.setLibraryPath(live);
  await assert.rejects(service.validateLibraryPath(parent), /嵌套/);
  await assert.rejects(service.validateLibraryPath(path.join(live, 'files', 'new'), true), /嵌套/);
  await assert.rejects(service.validateLibraryPath(profile), /应用数据/);
  const other = await initialize(path.join(root, 'outside'));
  const alias = path.join(profile, 'Libraries');
  await fs.symlink(other, alias, 'junction');
  await assert.rejects(service.createLibraryDirectory('新学期', 'semester'), /符号链接/);
  await assert.rejects(service.validateLibraryPath(alias), /符号链接/);
  await fs.unlink(alias);
  const reserved = await service.createLibraryDirectory('新学期', 'semester');
  await fs.rename(reserved, reserved + '-replaced');
  await fs.mkdir(reserved);
  await assert.rejects(service.validateLibraryPath(reserved), /替换/);
  await service.releaseLibraryDirectory(reserved);
  assert.deepEqual(await fs.readdir(reserved), []);
  const initialized = await service.createLibraryDirectory('重试', 'general');
  await initialize(initialized, '保留');
  const before = await index(initialized);
  await service.releaseLibraryDirectory(initialized);
  assert.deepEqual(await index(initialized), before);
  await assert.rejects(service.validateLibraryPath(path.join(initialized, 'files')), /嵌套/);
  await service.releaseLibraryDirectory(other);
  assert.ok(await index(other));
});

test('malformed or escaping catalog records cannot redirect a portable switch', async (t) => {
  const { root, profile, file } = await fixture(t);
  const good = { id: randomUUID(), name: '秋', root: './app-data/Library', kind: 'semester' };
  for (const records of [
    [{ ...good, root: './../escape' }],
    [{ ...good, id: 'invalid' }],
    [{ ...good, kind: 'unknown' }],
    [{ ...good, kind: undefined }],
    [{ ...good, apiKey: 'not-a-catalog-field' }],
    [good, { ...good, id: randomUUID(), root: './other' }],
    [good, { ...good, id: randomUUID(), name: '春', root: './app-data/Library/files' }],
  ]) {
    const contents = JSON.stringify({ libraries: records });
    await fs.writeFile(file, contents);
    await assert.rejects(settings(profile, root), /资料库|便携/);
    assert.equal(await fs.readFile(file, 'utf8'), contents);
  }
});

test('semester lifecycle is local, unique across switches, and rolled back with a failing activation', async (t) => {
  const { profile, file } = await fixture(t);
  const service = await settings(profile);
  const first = await service.createLibraryDirectory('第一学期', 'semester', true);
  await initialize(first);
  await service.setLibraryPath(first);
  const [spring] = service.knownLibraries();
  assert.equal(spring.currentSemester, true);
  const data = await index(first);
  const second = await service.createLibraryDirectory('第二学期', 'semester', true);
  await initialize(second);
  const rollback = await service.setLibraryPath(second);
  const [fall, old] = service.knownLibraries();
  assert.equal(fall.currentSemester, true);
  assert.equal(old.currentSemester, undefined);
  await rollback();
  assert.deepEqual(service.knownLibraries(), [spring]);
  const third = await initialize(path.join(profile, 'Reading'));
  await service.setLibraryPath(third);
  const [reading] = service.knownLibraries();
  assert.deepEqual(service.knownLibraries()[1], spring);
  await assert.rejects(
    service.updateLibrary(reading.id, reading.name, 'general', 'current'),
    /仅学期/,
  );
  await service.updateLibrary(spring.id, spring.name, 'semester', 'archived');
  const after = await settings(profile);
  await after.setLibraryPath(first);
  const [archived] = after.knownLibraries();
  assert.equal(archived.archived, true);
  assert.equal(archived.currentSemester, undefined);
  await after.updateLibrary(spring.id, '已恢复', 'semester', 'current');
  assert.equal(after.knownLibraries()[0].currentSemester, true);
  assert.equal(after.knownLibraries()[0].archived, undefined);
  assert.deepEqual(await index(first), data);
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  saved.libraries[1].kind = 'semester';
  saved.libraries[1].currentSemester = true;
  await fs.writeFile(file, JSON.stringify(saved));
  await assert.rejects(settings(profile), /指定一个当前学期/);
  await after.updateLibrary(spring.id, '普通', 'general');
  assert.equal(after.knownLibraries()[0].currentSemester, undefined);
  assert.equal(after.knownLibraries()[0].archived, undefined);
});
