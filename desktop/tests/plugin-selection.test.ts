import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectionInput } from '../electron/services/plugins/selection.ts';
import { actionResultText } from '../shared/plugin-actions.ts';
import { emptyLibrary, type Material, type StudyTask } from '../shared/model.ts';
import { pluginActionLimits } from '../plugin-sdk/contracts.ts';

const file: Material = {
  id: 'file',
  title: '资料',
  originalName: '/private/example.txt',
  category: '课件',
  size: 42,
  sourcePath: '/source',
  storedPath: '/stored',
  isManaged: true,
  tags: 'private',
  notes: 'private',
  isFavorite: false,
  addedAt: 0,
  customField: 'private',
};
const task: StudyTask = {
  id: 'plan',
  title: '复习',
  kind: '学习',
  content: '私密正文',
  materialIDs: ['file'],
  isAllDay: false,
  startsAt: 1,
  showOnCalendar: false,
  location: '私密地点',
  courseID: 'course',
};
const materials = { id: 'list', title: '清单', target: 'materials' } as const;
const plans = { ...materials, target: 'plans' } as const;
test('material actions expose only selected file metadata in the requested order', () => {
  const state = emptyLibrary();
  state.materials = [
    file,
    { ...file, id: 'other', title: '第二份', originalName: 'C:\\private\\two.txt' },
  ];
  const input = selectionInput(materials, state, ['other', 'file']);
  assert.deepEqual(input, {
    target: 'materials',
    actionID: 'list',
    items: [
      { title: '第二份', originalName: 'two.txt', category: '课件', size: 42 },
      { title: '资料', originalName: 'example.txt', category: '课件', size: 42 },
    ],
  });
  state.tasks = [task];
  for (const ids of [
    [],
    ['file', 'file'],
    ['plan'],
    ['file', 'missing'],
    Array.from({ length: 101 }, (_, i) => String(i)),
  ])
    assert.throws(() => selectionInput(materials, state, ids));
  state.materials[0] = { ...file, title: '资'.repeat(pluginActionLimits.inputBytes / 2) };
  assert.throws(() => selectionInput(materials, state, ['file']), /256 KiB/);
});
test('plan actions project series status and course name without exposing private fields', () => {
  const state = emptyLibrary();
  state.courses = [
    {
      id: 'course',
      name: '数学',
      colorHex: '#FFFFFF',
      semester: '',
      teacher: '',
      isArchived: false,
    },
  ];
  state.tasks = [
    task,
    { ...task, id: 'done', courseID: undefined, completedAt: 0 },
    { ...task, id: 'cancel', cancelledAt: 0 },
    { ...task, id: 'archive', archivedAt: 0, completedAt: 1 },
  ];
  const input = selectionInput(
    plans,
    state,
    state.tasks.map((t) => t.id),
  );
  assert.deepEqual(
    input.items,
    ['active', 'completed', 'cancelled', 'archived'].map((status) => ({
      title: '复习',
      kind: '学习',
      courseName: status === 'completed' ? null : '数学',
      status,
    })),
  );
  assert.throws(() => selectionInput(plans, state, ['file']));
});
test('action results preserve literal text and enforce the UTF-8 quota', () => {
  const limit = pluginActionLimits.resultBytes;
  const valid = 'é'.repeat(limit / 2);
  assert.equal(actionResultText(valid), valid);
  assert.equal(actionResultText('<b>文本</b>\n'), '<b>文本</b>\n');
  for (const value of [undefined, {}, [], '', ' \n', valid + 'a'])
    assert.throws(() => actionResultText(value), /16 KiB/);
});
