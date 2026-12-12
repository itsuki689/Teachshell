import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assignmentDeadline, assignmentRows, assignmentStatus } from '../shared/assignments.ts';
import { emptyLibrary } from '../shared/model.ts';
import { planSnapshot, swiftSeconds } from '../shared/plans.ts';
import { upcomingReminders } from '../shared/reminders.ts';
import { todayOverview } from '../shared/today.ts';
import {
  changePlanStatus,
  saveAdvancedPlan,
  validatePlans,
} from '../electron/services/course/plans.ts';
import { Repository } from '../electron/services/storage/repository.ts';

const day = '2026-12-01';
const at = (d: number, time = '18:00') =>
  '2026-12-' + String(d).padStart(2, '0') + 'T' + time + ':00+08:00';
const base = {
  title: '程序设计练习',
  kind: '作业',
  startsAt: at(1, '09:00'),
  deadline: at(1),
  hasExecutionTime: false,
  deadlineIsAllDay: false,
  showOnCalendar: false,
  deadlineReminder: 30,
};
const repeatRule = { frequency: 'weekly', interval: 1, until: at(24) };

test('ready work retains its independent DDL through restart; only explicit submission suppresses reminders and undo restores them', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ts-assignment-'));
  let repo = await Repository.open(root, { create: true });
  t.after(async () => {
    await repo.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  await repo.savePlan(base);
  const id = repo.state.tasks[0].id;
  const current = () => assignmentStatus(repo.state.tasks[0]);
  const alerts = () => upcomingReminders(repo.state, Date.parse(at(1, '10:00')));
  assert.equal(current(), 'notStarted');
  await repo.setPlanStatus(id, 'working');
  assert.equal(current(), 'working');
  await repo.setPlanStatus(id, 'ready');
  await repo.close();
  repo = await Repository.open(root);
  assert.equal(current(), 'ready');
  assert.equal(alerts().length, 1);
  assert.equal(todayOverview(repo.state, day).completed, 0);
  await repo.setPlanStatus(id, 'complete');
  assert.equal(current(), 'complete');
  assert.equal(alerts().length, 0);
  assert.equal(todayOverview(repo.state, day).completed, 1);
  await repo.undoPlanChange();
  assert.equal(current(), 'ready');
  assert.equal(alerts().length, 1);
  await repo.setPlanStatus(id, 'complete');
  await repo.setPlanStatus(id, 'notStarted');
  assert.equal(current(), 'notStarted');
  assert.equal(alerts().length, 1);
});

test('assignment workflow is per occurrence, survives a moved deadline and does not submit future work when splitting a series', () => {
  const state = emptyLibrary();
  saveAdvancedPlan(state, { ...base, repeatRule });
  const id = state.tasks[0].id;
  assert.throws(() => changePlanStatus(state, id, 'working'), /单次/);
  changePlanStatus(state, id, 'working', 'thisOccurrence', at(1));
  changePlanStatus(state, id, 'ready', 'thisOccurrence', at(8));
  saveAdvancedPlan(state, { id, deadline: at(9) }, 'thisOccurrence', at(8));
  const rows = assignmentRows(state.tasks, day);
  assert.deepEqual(
    rows.map((r) => assignmentStatus(r.task)),
    ['working', 'ready', 'notStarted', 'notStarted'],
  );
  assert.equal(rows[1].date, swiftSeconds(at(9)));
  assert.equal(rows[1].originalDate, swiftSeconds(at(8)));
  assert.deepEqual(
    assignmentRows(state.tasks, day, true).map((r) => r.id),
    [rows[1].id],
  );
  changePlanStatus(state, id, 'complete', 'thisOccurrence', at(8));
  assert.equal(assignmentRows(state.tasks, day, true).length, 0);
  saveAdvancedPlan(state, { id, title: '新组' }, 'thisAndFuture', at(8));
  const upcoming = assignmentRows(state.tasks, day).filter((r) => r.task.title === '新组');
  assert.equal(upcoming.filter((r) => r.task.completedAt != null).length, 1);
  assert.equal(upcoming.filter((r) => r.task.assignmentProgress === 'ready').length, 1);
  assert.equal(upcoming.filter((r) => assignmentStatus(r.task) === 'notStarted').length, 2);
  validatePlans(state);
});

test('editing a one-off assignment into a repeating one keeps history on the first occurrence only', () => {
  const state = emptyLibrary();
  saveAdvancedPlan(state, base);
  const id = state.tasks[0].id;
  changePlanStatus(state, id, 'ready');
  changePlanStatus(state, id, 'complete');
  saveAdvancedPlan(state, { id, repeatRule });
  assert.equal(assignmentStatus(planSnapshot(state.tasks[0], at(1))), 'complete');
  assert.equal(assignmentStatus(planSnapshot(state.tasks[0], at(8))), 'notStarted');
  changePlanStatus(state, id, 'reopen', 'thisOccurrence', at(1));
  saveAdvancedPlan(state, { id, title: '重命名' }, 'thisAndFuture', at(1));
  assert.equal(assignmentStatus(planSnapshot(state.tasks[0], at(1))), 'ready');
  assert.equal(assignmentStatus(planSnapshot(state.tasks[0], at(8))), 'notStarted');
});

test('only valid active assignment instances accept progress; old completed assignments and exceptions remain visible', () => {
  const state = emptyLibrary();
  saveAdvancedPlan(state, { ...base, kind: '复习', repeatRule });
  const id = state.tasks[0].id;
  assert.throws(() => changePlanStatus(state, id, 'ready', 'thisOccurrence', at(1)), /作业/);
  saveAdvancedPlan(state, { id, kind: '作业' }, 'thisOccurrence', at(8));
  changePlanStatus(state, id, 'ready', 'thisOccurrence', at(8));
  assert.equal(assignmentRows(state.tasks, day, true).length, 1);
  changePlanStatus(state, id, 'cancel', 'thisOccurrence', at(8));
  assert.throws(() => changePlanStatus(state, id, 'ready', 'thisOccurrence', at(8)), /取消/);
  assert.equal(assignmentRows(state.tasks, day).length, 0);
  saveAdvancedPlan(state, { ...base, completedAt: at(1) });
  assert.equal(assignmentStatus(assignmentRows(state.tasks, day)[0].task), 'complete');
  state.tasks[1].assignmentProgress = 'bad' as never;
  assert.throws(() => validatePlans(state), /作业进度/);
});

test('a long-running series seeks to the nearest pending instance, preserves distant explicit work and respects Shanghai all-day deadlines', () => {
  const state = emptyLibrary();
  saveAdvancedPlan(state, {
    ...base,
    deadline: '2010-01-01T00:00:00+08:00',
    deadlineIsAllDay: true,
    repeatRule: { frequency: 'daily', interval: 1 },
  });
  changePlanStatus(
    state,
    state.tasks[0].id,
    'ready',
    'thisOccurrence',
    '2011-01-01T00:00:00+08:00',
  );
  const rows = assignmentRows(state.tasks, day);
  assert.equal(rows.length, 33);
  assert.equal(assignmentStatus(rows[0].task), 'ready');
  assert.equal(assignmentDeadline(rows[2].task), Date.parse(at(2, '00:00')) - 1);
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
});
