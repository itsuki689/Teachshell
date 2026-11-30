import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planExecutionLabel,
  planIsOverdue,
  scheduleTitleLines,
} from '../shared/schedule-presentation.ts';
import type { StudyTask } from '../shared/model.ts';
const plan = (extra: Partial<StudyTask> = {}): StudyTask => ({
  id: 'plan',
  title: 'Test',
  content: '',
  kind: '学习',
  materialIDs: [],
  startsAt: '2026-11-30T09:35:00+08:00',
  isAllDay: false,
  showOnCalendar: true,
  ...extra,
});
test('short weekly cards preserve a detail line and never exceed four title lines', () => {
  assert.equal(scheduleTitleLines(60), 2);
  assert.equal(scheduleTitleLines(48), 1);
  assert.equal(scheduleTitleLines(18), 1);
  assert.equal(scheduleTitleLines(200), 4);
});
test('execution labels distinguish untimed, all-day and timed plans including legacy defaults', () => {
  assert.match(planExecutionLabel(plan()), /09:35/);
  assert.doesNotMatch(planExecutionLabel(plan({ isAllDay: true })), /09:35/);
  assert.equal(planExecutionLabel(plan({ hasExecutionTime: false })), '待安排');
  assert.equal(planExecutionLabel(plan({ deadline: '2026-12-01T10:00:00+08:00' })), '待安排');
});
test('overdue status respects Shanghai all-day dates and completed/cancelled/optional plans', () => {
  const now = Date.parse('2026-11-30T10:00:00+08:00');
  const due = plan({ deadline: '2026-11-30T09:00:00+08:00', completionRequired: true });
  assert.equal(planIsOverdue(due, now), true);
  assert.equal(planIsOverdue({ ...due, deadlineIsAllDay: true }, now), false);
  assert.equal(
    planIsOverdue({ ...due, deadlineIsAllDay: true }, Date.parse('2026-12-01T00:01:00+08:00')),
    true,
  );
  for (const change of [
    { completedAt: due.startsAt },
    { cancelledAt: due.startsAt },
    { completionRequired: false },
  ])
    assert.equal(planIsOverdue({ ...due, ...change }, now), false);
});
