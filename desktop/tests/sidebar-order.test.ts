import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyLibrary } from '../shared/model.ts';
import { orderedCourses, reorderCourses } from '../shared/course-order.ts';
test('filtered sidebar reorder preserves hidden course slots and unknown fields', () => {
  const state = emptyLibrary();
  state.courses = ['A', 'B', 'C', 'D'].map((id) => ({
    id,
    name: id,
    semester: '',
    teacher: '',
    colorHex: '#123456',
    isArchived: false,
  }));
  state.sidebarCourseOrder = ['A', 'B', 'C', 'D'];
  reorderCourses(state, 'D', 'A', ['A', 'C', 'D']);
  assert.deepEqual(
    orderedCourses(state).map((c) => c.id),
    ['D', 'B', 'A', 'C'],
  );
  reorderCourses(state, 'D', undefined, ['D', 'A', 'C']);
  assert.deepEqual(state.sidebarCourseOrder, ['A', 'B', 'C', 'D']);
  assert.throws(() => reorderCourses(state, 'B', 'A', ['A', 'C']));
});
