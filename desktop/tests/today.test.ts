import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decodeLibrary, emptyLibrary, type StudyTask } from '../shared/model.ts';
import { swiftSeconds } from '../shared/plans.ts';
import { shanghaiDayKey, type TimetableTerm } from '../shared/timetable.ts';
import { todayFocus, todayOverview } from '../shared/today.ts';

const day = '2026-10-26';
const at = (d: number, time = '09:00') => '2026-10-' + d + 'T' + time + ':00+08:00';
function task(id: string, fields: Partial<StudyTask> = {}): StudyTask {
  return {
    id,
    title: id,
    kind: '任务',
    content: '',
    materialIDs: [],
    startsAt: at(26),
    hasExecutionTime: false,
    isAllDay: false,
    showOnCalendar: true,
    ...fields,
  };
}
const overview = (...tasks: StudyTask[]) => todayOverview({ ...emptyLibrary(), tasks }, day);
test('today preserves moved classes, skips cancelled and undated classes, and uses the real Shanghai clock', async () => {
  const state = decodeLibrary(
    JSON.parse(await readFile(new URL('./fixtures/swift-schema9.json', import.meta.url), 'utf8')),
  );
  state.tasks = [];
  const term = state.timetableTerms[0] as unknown as TimetableTerm;
  const moved = term.reschedules[0];
  for (const date of [term.cancellations[0].date, moved.originalDate]) {
    assert.deepEqual(todayOverview(state, shanghaiDayKey(date)).agenda, []);
  }
  const key = shanghaiDayKey(moved.date);
  const result = todayOverview(state, key);
  assert.equal(result.agenda[0].meeting?.rescheduleID, moved.id);
  assert.equal(result.agenda[0].time, '10:10 – 12:00');
  assert.equal(result.total, 0);
  assert.equal(todayFocus(result, Date.parse(key + 'T02:15:00Z'))?.label, '进行中');
  assert.equal(todayFocus(result, Date.parse(key + 'T12:00:00+08:00')), undefined);
  delete term.weekOneMonday;
  term.reschedules = [];
  assert.deepEqual(todayOverview(state, key).agenda, []);
});

test('execution, submission and completion count once per occurrence and statuses stay distinct', () => {
  const result = overview(
    task('作业', { hasExecutionTime: true, deadline: at(26, '19:00'), completedAt: at(26) }),
    task('取消', { hasExecutionTime: true, cancelledAt: at(26), deadline: at(26) }),
    task('归档', { archivedAt: at(25), deadline: at(25) }),
    task('仅供参考', { hasExecutionTime: true, completionRequired: false }),
    task('日历隐藏', { hasExecutionTime: true, showOnCalendar: false, deadline: at(26, '15:00') }),
  );
  assert.deepEqual(
    result.due.map((e) => e.title),
    ['日历隐藏', '作业'],
  );
  assert.equal(result.agenda.length, 2);
  assert.ok(result.agenda.some((e) => e.title === '作业' && e.completed));
  assert.equal(result.total, 2);
  assert.equal(result.completed, 1);
  assert.equal(result.overdue.length, 0);
  assert.equal(todayFocus(result, Date.parse(at(26, '10:10')))?.event.title, '日历隐藏');
});

test('all-day remains due until Shanghai midnight, with a seven-day inclusive lookahead and no completed backlog', () => {
  const tasks = [
    task('昨日', { deadline: '2026-10-25T15:59:59Z' }),
    task('当天', { deadline: '2026-10-25T16:00:00Z', deadlineIsAllDay: true }),
    task('次日', { deadline: '2026-10-26T16:00:00Z' }),
    task('第七天', { deadline: '2026-11-02T15:59:59Z' }),
    task('更晚', { deadline: '2026-11-02T16:00:00Z' }),
    task('已完成', { deadline: at(15), completedAt: at(24) }),
    task('已取消', { deadline: at(28), cancelledAt: at(24) }),
    task('早期', { deadline: '2020-07-01T12:00:00Z' }),
  ];
  const result = overview(...tasks);
  assert.deepEqual(
    result.due.map((e) => e.title),
    ['当天'],
  );
  assert.deepEqual(
    result.overdue.map((e) => e.title),
    ['昨日', '早期'],
  );
  assert.deepEqual(
    result.upcoming.map((e) => e.title),
    ['次日', '第七天'],
  );
  assert.equal(todayFocus(result, Date.parse(at(26, '23:59')))?.event.title, '当天');
  const next = todayOverview({ ...emptyLibrary(), tasks }, '2026-10-27');
  assert.equal(next.overdue[0].title, '当天');
  assert.equal(next.due[0].title, '次日');
});

test('recurrences retain original anchors through moved deadlines, per-occurrence completion and cancellation', () => {
  const series = task('每日练习', {
    startsAt: at(20),
    hasExecutionTime: true,
    deadline: at(20, '17:00'),
    repeatRule: { frequency: 'daily', interval: 1, until: at(30) },
    exceptions: [
      { originalDate: at(22), deadline: at(26, '12:00') },
      { originalDate: at(23), deadline: at(29, '15:00') },
      { originalDate: at(25), completedAt: at(25) },
      { originalDate: at(26), completedAt: at(26) },
      { originalDate: at(27), cancelledAt: at(26) },
      { originalDate: at(28), deadline: at(25, '17:00') },
    ],
  });
  const result = overview(series);
  assert.equal(result.total, 2);
  assert.equal(result.completed, 1);
  assert.equal(result.agenda[0].completed, true);
  assert.deepEqual(
    result.due.map((e) => e.plan?.originalDate),
    [swiftSeconds(at(22)), swiftSeconds(at(26))],
  );
  assert.deepEqual(
    result.overdue.map((e) => e.plan?.originalDate),
    [swiftSeconds(at(28))],
  );
  assert.deepEqual(
    result.upcoming.map((e) => e.plan?.originalDate),
    [23, 29, 30].map((n) => swiftSeconds(at(n))),
  );
  assert.equal(todayFocus(result, Date.parse(at(26, '13:00'))), undefined);
});

test('a series ending years ago seeks its last unresolved occurrence and monthly dates honor month ends', () => {
  const result = overview(
    task('月末', {
      deadline: '2001-01-31T09:00:00+08:00',
      repeatRule: { frequency: 'monthly', interval: 1, until: '2012-03-31T00:00:00+08:00' },
      exceptions: [{ originalDate: '2012-03-31T09:00:00+08:00', completedAt: at(20) }],
    }),
  );
  assert.equal(result.overdue.length, 1);
  assert.equal(shanghaiDayKey(result.overdue[0].date), '2012-02-29');
  assert.deepEqual(result.upcoming, []);
});

test('the next time-sensitive item yields to an ongoing event and ignores completed or elapsed entries', () => {
  const result = overview(
    task('已完成', { deadline: at(26, '08:45'), completedAt: at(26, '07:30') }),
    task('研讨', { hasExecutionTime: true, endsAt: at(26, '10:30') }),
    task('提交', { deadline: at(26, '10:40') }),
    task('笔记', { hasExecutionTime: true, startsAt: at(26, '11:00') }),
  );
  const focus = (time: string) => todayFocus(result, Date.parse(at(26, time)));
  assert.equal(focus('08:00')?.event.title, '研讨');
  assert.equal(focus('09:10')?.label, '进行中');
  assert.equal(focus('10:30')?.label, '下一项截止');
  assert.equal(focus('10:41')?.event.title, '笔记');
  assert.equal(focus('12:00'), undefined);
  assert.equal(todayFocus(overview(), Date.now()), undefined);
});

test('execution week and deadline week may differ, while a cancelled occurrence hides both and an individual reopen wins', () => {
  const series = task('实验', {
    startsAt: '2026-09-19T09:00:00+08:00',
    hasExecutionTime: true,
    deadline: '2026-10-20T19:00:00+08:00',
    repeatRule: { frequency: 'daily', interval: 1, until: '2026-09-30T00:00:00+08:00' },
    exceptions: [
      { originalDate: '2026-09-25T09:00:00+08:00', cancelledAt: at(25) },
      { originalDate: '2026-09-26T09:00:00+08:00', completedOverride: false },
    ],
  });
  const pending = overview(series);
  assert.equal(pending.due.length, 0);
  assert.equal(shanghaiDayKey(pending.overdue[0].date), '2026-10-25');
  assert.equal(shanghaiDayKey(pending.upcoming[0].date), '2026-10-27');
  const reopened = overview({ ...series, completedAt: at(25) });
  assert.equal(reopened.overdue.length, 0);
  assert.equal(reopened.upcoming.length, 1);
  assert.equal(shanghaiDayKey(reopened.upcoming[0].date), '2026-10-27');
});
