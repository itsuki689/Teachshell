import assert from 'node:assert/strict';
import test from 'node:test';
import { ref } from 'vue';
import { useListSelection } from '../src/composables/useListSelection.ts';

test('plan and homework selections keep visible order and a stable shift anchor', () => {
  const list = useListSelection(ref(['a', 'b', 'c', 'd']));
  list.select('d');
  list.select('b', { metaKey: true });
  assert.deepEqual(list.selectedKeys.value, ['b', 'd']);
  list.select('d', { ctrlKey: true });
  assert.deepEqual(list.selectedKeys.value, ['b']);
  list.select('b', { shiftKey: true });
  assert.deepEqual(list.selectedKeys.value, ['b', 'c', 'd']);
  list.select('c', { shiftKey: true });
  assert.deepEqual(list.selectedKeys.value, ['c', 'd']);
  assert.equal(list.cursor.value, 'c');
  list.select('d', {}, true);
  assert.deepEqual(list.selectedKeys.value, ['c']);
});

test('opening a menu keeps existing selections and selects an unselected target alone', () => {
  const list = useListSelection(ref(['a', 'b', 'c']));
  list.select('b');
  list.select('a', { ctrlKey: true });
  list.showContext('b', 10, 20);
  assert.deepEqual(list.selectedKeys.value, ['a', 'b']);
  assert.deepEqual(list.contextMenu.value, { x: 10, y: 20 });
  list.showContext('c', 50, 30);
  assert.deepEqual(list.selectedKeys.value, ['c']);
  list.clearSelection();
  assert.equal(list.contextMenu.value, undefined);
  assert.deepEqual(list.selectedKeys.value, []);
  assert.equal(list.cursor.value, '');
  assert.equal(list.anchor.value, '');
});

test('refresh reconciles after loading, closes stale menus and discards removed anchors', () => {
  const paths = ref(['a', 'b', 'c']);
  const list = useListSelection(paths);
  list.select('b');
  list.select('c', { metaKey: true });
  list.showContext('c', 10, 20);
  paths.value = [];
  assert.deepEqual(list.selectedKeys.value, []);
  paths.value = ['a', 'b', 'd'];
  list.retainSelection();
  assert.deepEqual(list.selected.value, ['b']);
  assert.equal(list.contextMenu.value, undefined);
  assert.equal(list.cursor.value, 'b');
  list.select('d', { shiftKey: true });
  assert.deepEqual(list.selectedKeys.value, ['b', 'd']);
});
