import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { emptyLibrary } from '../shared/model.ts';
import { buildSearchIndex, searchIndexes, type SearchRequest } from '../shared/workspace-search.ts';
import { LibrarySearch } from '../electron/services/storage/library-search.ts';
import {
  libraryIndexRevision,
  readLibraryIndex,
} from '../electron/services/storage/read-only-library.ts';

function fixture() {
  const state = emptyLibrary();
  const id = randomUUID().toUpperCase();
  state.courses = [
    {
      id,
      name: '统计学',
      teacher: 'Chen',
      semester: '秋季',
      colorHex: '#224466',
      isArchived: true,
    },
  ];
  state.materials = Array.from({ length: 36 }, (_, i) => ({
    id: randomUUID().toUpperCase(),
    title: '笔记 ' + (i + 1),
    courseID: id,
    originalName: 'Lecture' + (i + 1) + '.pdf',
    storedPath: '',
    sourcePath: '/private/document',
    category: '讲义',
    notes: '离散分布',
    tags: '期末',
    isManaged: false,
    isFavorite: false,
    size: 10,
    addedAt: 10,
  }));
  state.tasks = [
    {
      id: randomUUID().toUpperCase(),
      title: '报告',
      content: '分析',
      location: '理科楼',
      courseID: id,
      startsAt: '2026-12-11T18:00:00Z',
      deadline: '2026-12-12T17:35:00Z',
      kind: '作业',
      assignmentProgress: 'ready',
      isAllDay: false,
      showOnCalendar: true,
      materialIDs: [],
    },
  ];
  return state;
}

test('search matches course, material and assignment metadata, in Shanghai time, without exporting private text', () => {
  const state = fixture();
  const index = buildSearchIndex(state);
  const find = (query: string) =>
    searchIndexes([{ index }], { query, filter: 'all', offset: 0 }).hits;
  assert.equal(find('秋季 CHEN')[0].title, '统计学');
  assert.equal(find('统计学 lecture7.pDf  期末 离散')[0].title, '笔记 7');
  assert.equal(find('笔记 2')[0].title, '笔记 2');
  assert.equal(find('document').length, 0);
  const rows = find('报告 理科楼 分析 2026-12-13 待提交');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'assignment');
  assert.match(rows[0].detail, /已完成待提交.*01:35/);
  assert.doesNotMatch(JSON.stringify(rows), /分析|理科楼/);
  assert.equal(find('   ').length, 0);
  state.tasks[0].completedAt = 10;
  assert.equal(
    searchIndexes([{ index: buildSearchIndex(state) }], {
      query: '已提交',
      filter: 'assignment',
      offset: 0,
    }).hits.length,
    1,
  );
});

test('bounded previews, numeric ordering and paging keep identical IDs in separate libraries accessible', () => {
  const index = buildSearchIndex(fixture());
  const sources = ['A', 'B'].map((libraryID) => ({ libraryID, index }));
  const search = (offset: number, filter: SearchRequest['filter'] = 'material') =>
    searchIndexes(sources, { query: '笔记', filter, offset });
  assert.equal(search(0, 'all').hits.length, 6);
  assert.equal(search(0, 'all').counts.material, 72);
  const rows = [0, 30, 60].flatMap((offset) => search(offset).hits);
  assert.equal(rows[6].title, '笔记 7');
  assert.equal(rows[35].title, '笔记 36');
  assert.equal(rows[36].id, rows[0].id);
  assert.equal(new Set(rows.map((row) => row.libraryID + row.id)).size, 72);
  assert.equal(search(90).hits.length, 0);
});

async function directory(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-search-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('a read-only search never acquires a lock, recreates an offline root or serves a stale cache', async (t) => {
  const temp = await directory(t);
  const entry = (name: string) => ({
    id: randomUUID(),
    name,
    kind: 'semester' as const,
    archived: true,
    root: path.join(temp, name),
  });
  const good = entry('秋季'),
    offline = entry('春季'),
    broken = entry('损坏');
  const state = fixture();
  const filename = path.join(good.root, 'library.json');
  for (const item of [good, broken]) {
    await fs.mkdir(item.root);
    await fs.writeFile(path.join(item.root, '.teachshelf-electron.json'), '{}');
    await fs.writeFile(
      path.join(item.root, 'library.json'),
      item === good ? JSON.stringify(state) : '{',
    );
  }
  const service = new LibrarySearch();
  const find = (query = '统计学') =>
    service.search({
      entries: [good, offline, broken],
      request: { query, filter: 'course', offset: 0 },
    });
  const before = await fs.stat(filename);
  const result = await find();
  assert.deepEqual(result.unavailable, [offline.id, broken.id]);
  assert.equal(result.hits[0].libraryID, good.id);
  assert.equal((await fs.stat(filename)).mtimeMs, before.mtimeMs);
  assert.equal(await fs.readFile(filename, 'utf8'), JSON.stringify(state));
  assert.deepEqual((await fs.readdir(good.root)).sort(), [
    '.teachshelf-electron.json',
    'library.json',
  ]);
  await assert.rejects(fs.stat(offline.root), { code: 'ENOENT' });
  for (const name of [
    '.desktop-writer.lock',
    '.desktop-restore.json',
    '.desktop-transaction.json',
    '.material-relocation.json',
  ]) {
    const lock = path.join(good.root, name);
    await fs.mkdir(lock);
    const blocked = await find();
    assert.equal(blocked.hits.length, 0);
    assert.ok(blocked.unavailable.includes(good.id));
    await fs.rmdir(lock);
    assert.equal((await find()).hits.length, 1);
  }
  const old = await libraryIndexRevision(good.root);
  state.courses[0].name = '数学分析';
  await fs.writeFile(filename, JSON.stringify(state));
  await assert.rejects(readLibraryIndex(good.root, old), /已变化/);
  assert.equal((await find()).hits.length, 0);
  assert.equal((await find('数学分析')).hits.length, 1);
  await fs.rename(good.root, path.join(temp, 'renamed'));
  assert.equal((await find('数学分析')).hits.length, 0);
});
