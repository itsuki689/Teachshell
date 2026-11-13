import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { inflateRawSync } from 'node:zlib';
import { Repository } from '../electron/services/storage/repository.ts';
import { randomUUID } from 'node:crypto';
import { exportMaterialZip, zipEntries } from '../electron/services/resource/zip-export.ts';
import { fileClipboardFormats, osFormat } from '../electron/services/resource/clipboard-files.ts';
function unzip(bytes: Buffer) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])),
    count = bytes.readUInt16LE(end + 10),
    result = new Map<string, Buffer>();
  let central = bytes.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    assert.equal(bytes.readUInt32LE(central), 0x02014b50);
    assert.ok(bytes.readUInt16LE(central + 8) & 0x800);
    const size = bytes.readUInt32LE(central + 20),
      nameLen = bytes.readUInt16LE(central + 28),
      extra = bytes.readUInt16LE(central + 30),
      comment = bytes.readUInt16LE(central + 32),
      local = bytes.readUInt32LE(central + 42);
    const name = bytes.subarray(central + 46, central + 46 + nameLen).toString('utf8');
    const offset = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28),
      body = bytes.subarray(offset, offset + size);
    result.set(name, bytes.readUInt16LE(central + 10) === 8 ? inflateRawSync(body) : body);
    central += 46 + nameLen + extra + comment;
  }
  return result;
}
async function fixture(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'zip-sync-')));
  const repo = await Repository.open(path.join(root, 'library'), { create: true });
  t.after(async () => {
    await repo.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  await repo.createCourse({ name: '课程一' });
  await repo.createCourse({ name: '课程二' });
  const [a, b] = repo.state.courses;
  await repo.createFolder({ name: '章节 中&文', courseID: a.id });
  const folder = repo.state.materialFolders[0];
  await fs.writeFile(path.join(root, '讲义.pdf'), '真实 PDF fixture bytes 中文');
  await repo.importFiles([path.join(root, '讲义.pdf')], {
    courseID: a.id,
    folderID: folder.id,
    copy: true,
  });
  await repo.importFiles([path.join(root, '讲义.pdf')], { courseID: b.id, copy: true });
  return { root, repo, a, b, folder };
}
test('ZIP preserves native course/folder grouping, UTF-8 names and exact bytes without changing library', async (t) => {
  const { root, repo, a, b } = await fixture(t),
    before = await fs.readFile(path.join(repo.root, 'library.json'));
  const target = path.join(root, '课程资料.zip');
  await exportMaterialZip(
    repo,
    repo.state.materials.map((m) => m.id),
    target,
  );
  const contents = unzip(await fs.readFile(target));
  assert.equal(contents.size, 2);
  assert.equal(
    contents.get(`课程资料/课程一 [${a.id}]/章节 中&文/讲义.pdf`)?.toString(),
    '真实 PDF fixture bytes 中文',
  );
  assert.ok(contents.has(`课程资料/课程二 [${b.id}]/讲义.pdf`));
  assert.deepEqual(await fs.readFile(path.join(repo.root, 'library.json')), before);
  const one = path.join(root, '单科.zip');
  await exportMaterialZip(repo, [repo.state.materials[0].id], one);
  assert.ok(unzip(await fs.readFile(one)).has('课程资料/章节 中&文/讲义.pdf'));
});
test('ZIP never overwrites existing files or exports inside the library; staging is cleaned', async (t) => {
  const { root, repo } = await fixture(t),
    ids = repo.state.materials.map((m) => m.id),
    target = path.join(root, '已有.zip');
  await fs.writeFile(target, 'existing user bytes');
  await assert.rejects(exportMaterialZip(repo, ids, target), /已存在/);
  assert.equal(await fs.readFile(target, 'utf8'), 'existing user bytes');
  await assert.rejects(exportMaterialZip(repo, ids, path.join(repo.root, '危险.zip')), /以外/);
  assert.equal(
    (await fs.readdir(root)).some((n) => n.startsWith('.teachshell-export-')),
    false,
  );
});
test('slow ZIP copying leaves repository reads/mutations usable and detects concurrent source edits', async (t) => {
  const { root, repo } = await fixture(t),
    m = repo.state.materials[0],
    source = await repo.resolveMaterial(m.id);
  let ready!: () => void, proceed!: () => void;
  const started = new Promise<void>((r) => (ready = r)),
    resume = new Promise<void>((r) => (proceed = r)),
    original = fs.copyFile;
  const mock = t.mock.method(fs, 'copyFile', async (...args: Parameters<typeof fs.copyFile>) => {
    if (args[0] === source) {
      ready();
      await resume;
    }
    return original(...args);
  });
  const target = path.join(root, '并发.zip'),
    exporting = exportMaterialZip(repo, [m.id], target);
  const rejection = assert.rejects(exporting, /变化/);
  await started;
  await repo.createCourse({ name: '压缩时仍可编辑' });
  await fs.writeFile(source, '外部更新');
  proceed();
  await rejection;
  mock.mock.restore();
  await assert.rejects(fs.stat(target), { code: 'ENOENT' });
  assert.ok(repo.state.courses.some((c) => c.name === '压缩时仍可编辑'));
});
test('file clipboard serializes real file URLs and escapes macOS filename property lists', () => {
  const files =
    process.platform === 'win32'
      ? ['C:\\资料\\讲义 & 课件.pdf', 'C:\\资料\\第二份.pdf']
      : ['/资料/讲义 & 课件.pdf', '/资料/第二份.pdf'];
  const mac = fileClipboardFormats(files, 'darwin');
  assert.equal(mac.length, 2);
  assert.match(mac[0][osFormat('NSFilenamesPboardType')]!, /&amp;/);
  assert.match(mac[0][osFormat('public.file-url')]!, /^file:/);
  assert.ok(mac[0][osFormat('public.file-url')]!.includes('%'));
  const linux = fileClipboardFormats(files, 'linux')[0];
  assert.match(linux[osFormat('x-special/gnome-copied-files')]!, /^copy\nfile:/);
  assert.throws(() => fileClipboardFormats([], 'linux'));
  assert.throws(() => fileClipboardFormats(['relative'], 'linux'));
});

test('guarded read-only workspace operations reject stale sessions before external side effects', async (t) => {
  const { repo } = await fixture(t);
  let called = false;
  await assert.rejects(
    repo.withMutationGuard(
      () => {
        throw new Error('stale workspace');
      },
      () =>
        repo.withWorkspace(async () => {
          called = true;
        }),
    ),
    /stale workspace/,
  );
  assert.equal(called, false);
});

test('ZIP names remain distinct across Unicode/case collisions and reject cyclic folders', async (t) => {
  const { repo } = await fixture(t),
    state = repo.state,
    first = state.materials[0];
  const a = { ...first, id: randomUUID(), originalName: 'é.txt' },
    b = { ...first, id: randomUUID(), originalName: 'e\u0301.TXT' };
  state.materials = [a, b];
  const entries = zipEntries(state, [a.id, b.id]);
  assert.equal(new Set(entries.map((e) => e.entry.normalize('NFD').toLowerCase())).size, 2);
  assert.ok(entries.some((e) => e.entry.includes('(2)')));
  state.materialFolders[0].name = '../CON:危险';
  assert.ok(
    zipEntries(state, [a.id])[0]
      .entry.split('/')
      .every((part) => part !== '.' && part !== '..' && !part.includes(':')),
  );
  state.materialFolders[0].parentID = state.materialFolders[0].id;
  await assert.rejects(async () => zipEntries(state, [a.id]), /循环/);
});
