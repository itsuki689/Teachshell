import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { scheduleTimeline } from '../shared/schedule-drag.ts';
import { quickPlanRange, quickPlanValues } from '../shared/schedule-quick-add.ts';
import { shanghaiDayKey } from '../shared/timetable.ts';
import { dateMs } from '../shared/model.ts';
import { Repository } from '../electron/services/storage/repository.ts';
const timeline = scheduleTimeline(900, 2, [
  { section: 1, startMinute: 487, endMinute: 538 },
  { section: 2, startMinute: 550, endMinute: 600 },
]);
const input = {
  day: '2026-11-13',
  range: { start: 487, end: 538 },
  title: ' 复习 ',
  location: ' 图书馆 ',
  colorHex: '#39786b',
};
test('Swift quick add selects the actual period using unsnapped coordinates', () => {
  assert.deepEqual(quickPlanRange(timeline.y(487) + 0.01, timeline), { start: 487, end: 538 });
  assert.deepEqual(quickPlanRange(timeline.y(537.9), timeline), { start: 487, end: 538 });
  assert.deepEqual(quickPlanRange(timeline.y(550), timeline), { start: 550, end: 600 });
});
test('free time snaps by ten minutes, clips at midnight and rejects outside canvas', () => {
  assert.deepEqual(quickPlanRange(timeline.y(750), timeline), { start: 750, end: 810 });
  assert.deepEqual(quickPlanRange(timeline.y(1438), timeline), { start: 1439, end: 1440 });
  for (const y of [NaN, Infinity, -1, timeline.height])
    assert.equal(quickPlanRange(y, timeline), undefined);
});
test('quick plan uses Shanghai date, native color and no completion requirement', () => {
  const value = quickPlanValues(input);
  assert.equal(value.title, '复习');
  assert.equal(value.location, '图书馆');
  assert.equal(value.colorHex, '#39786B');
  assert.equal(value.completionRequired, false);
  assert.equal(value.isAllDay, false);
  assert.equal(value.hasExecutionTime, true);
  assert.equal(new Date(dateMs(value.startsAt)).toISOString(), '2026-11-13T00:07:00.000Z');
  const midnight = quickPlanValues({ ...input, range: { start: 1430, end: 1440 } });
  assert.equal(shanghaiDayKey(midnight.endsAt), '2026-11-14');
  for (const patch of [
    { day: '2026-02-30' },
    { title: ' ' },
    { colorHex: 'red' },
    { range: { start: 600, end: 500 } },
    { range: { start: 0.5, end: 60 } },
  ])
    assert.throws(() => quickPlanValues({ ...input, ...patch }));
});
test('quick plan is durable, preserves native settings and respects the persistent off switch', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-plan-'));
  let repo: Repository | undefined;
  try {
    repo = await Repository.open(root, { create: true });
    await repo.createCourse({ name: '测试课', colorHex: '#123456' });
    const courseID = repo.state.courses[0].id;
    await repo.createQuickPlan({ ...input, courseID });
    const saved = repo.state.tasks[0];
    assert.equal(saved.courseID, courseID);
    assert.equal(saved.completionRequired, false);
    await repo.saveQuickPlanCreation(false);
    await assert.rejects(repo.createQuickPlan(input), /已关闭/);
    assert.throws(() => repo!.saveQuickPlanCreation('true' as unknown as boolean));
    await repo.close();
    repo = await Repository.open(root);
    assert.equal(repo.state.allowQuickPlans, false);
    assert.equal(repo.state.tasks.length, 1);
    assert.deepEqual(repo.state.tasks[0], saved);
    await repo.saveQuickPlanCreation(true);
    await repo.createQuickPlan(input);
    assert.equal(repo.state.tasks.length, 2);
  } finally {
    await repo?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
