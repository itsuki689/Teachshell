import { test } from 'node:test';
import assert from 'node:assert/strict';
import { materialBrowserRows } from '../shared/material-browser.ts';
import type { Material, MaterialFolder } from '../shared/model.ts';
const folders: MaterialFolder[] = [
  { id: 'a', name: '课件', createdAt: 1 },
  { id: 'b', name: '第一章', parentID: 'a', createdAt: 1 },
  { id: 'c', name: '练习', createdAt: 1 },
  { id: 'empty', name: '空目录', parentID: 'a', createdAt: 1 },
];
const material = (id: string, folderID?: string) => ({ id, folderID, title: id }) as Material;
const records = [material('nested', 'b'), material('sibling', 'c'), material('loose')];
const base = {
  folders,
  materials: records,
  expanded: new Set<string>(),
  filtered: false,
  query: '',
  allowFolderMatch: true,
};
test('collapsed folders still represent every selectable descendant exactly once', () => {
  const rows = materialBrowserRows(base);
  assert.deepEqual(rows.find((row) => row.id === 'a')?.materialIDs, ['nested']);
  assert.deepEqual([...new Set(rows.flatMap((row) => row.materialIDs))].sort(), [
    'loose',
    'nested',
    'sibling',
  ]);
  assert.equal(
    rows.some((row) => row.id === 'nested'),
    false,
  );
});
test('filtered results retain ancestry and auto-expand without mutating expansion memory', () => {
  const rows = materialBrowserRows({
    ...base,
    materials: [records[0]],
    filtered: true,
    query: 'nested',
  });
  assert.deepEqual(
    rows.map((row) => row.id),
    ['a', 'b', 'nested'],
  );
  assert.deepEqual(
    rows[2].ancestors.map((folder) => folder.id),
    ['a', 'b'],
  );
  assert.equal(base.expanded.size, 0);
});
test('current-folder filtering cannot return a matching file from a sibling folder', () => {
  const rows = materialBrowserRows({
    ...base,
    rootID: 'a',
    filtered: true,
    query: 'sibling',
    materials: [records[1]],
  });
  assert.deepEqual(rows, []);
});
test('search can find an empty directory in the current folder', () => {
  const rows = materialBrowserRows({
    ...base,
    rootID: 'a',
    materials: [],
    filtered: true,
    query: '空目录',
  });
  assert.deepEqual(
    rows.map((row) => row.id),
    ['empty'],
  );
});
test('search retains and opens the ancestors of a matching empty directory', () => {
  const rows = materialBrowserRows({
    ...base,
    materials: [],
    filtered: true,
    query: '空目录',
  });
  assert.deepEqual(
    rows.map((row) => row.id),
    ['a', 'empty'],
  );
  assert.equal(rows[0].expanded, true);
  assert.deepEqual(
    rows[1].ancestors.map((folder) => folder.id),
    ['a'],
  );
  assert.equal(base.expanded.size, 0);
});
test('matching directory names outside the current folder cannot leak into its results', () => {
  const rows = materialBrowserRows({
    ...base,
    rootID: 'c',
    materials: [],
    filtered: true,
    query: '空目录',
  });
  assert.deepEqual(rows, []);
});
test('category and format filters omit unrelated empty folders', () => {
  const rows = materialBrowserRows({
    ...base,
    filtered: true,
    materials: [records[0]],
    allowFolderMatch: false,
  });
  assert.deepEqual(
    rows.map((row) => row.id),
    ['a', 'b', 'nested'],
  );
});
test('cyclic legacy directory data terminates instead of duplicating rows', () => {
  const rows = materialBrowserRows({
    ...base,
    rootID: 'x',
    folders: [
      { id: 'x', name: 'x', parentID: 'y', createdAt: 1 },
      { id: 'y', name: 'y', parentID: 'x', createdAt: 1 },
    ],
    materials: [material('record', 'y')],
    expanded: new Set(['x', 'y']),
  });
  assert.deepEqual(
    rows.map((row) => row.id),
    ['y', 'record'],
  );
});
