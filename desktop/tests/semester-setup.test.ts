import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initialSemester } from '../electron/services/storage/semester-setup.ts';
import {
  importUndergraduateTimetable,
  readTimetableTerms,
} from '../electron/services/course/timetable.ts';
import { previewTimetableImport } from '../electron/services/course/timetable-preview.ts';
import { defaultReminderRule, readReminderSettings } from '../shared/reminders.ts';
import { shanghaiDayKey } from '../shared/timetable.ts';
import type { SemesterSetup } from '../shared/api.ts';

const setup: SemesterSetup = {
  current: true,
  monday: '2026-08-31',
  weekCount: 18,
  schedule: 'undergraduate',
  inheritPreferences: false,
};
const data = {
  name: '学校课表 2026 秋季',
  courses: [{ name: '数学', weeks: [1, 2], week_time: 1, start_time: 1, time_count: 1 }],
};

test('first import applies wizard dates and times once, preview does not mutate and later terms stay separate', () => {
  const state = initialSemester('秋季', setup);
  const before = structuredClone(state);
  assert.equal(previewTimetableImport(state, data).replacing, false);
  assert.deepEqual(state, before);
  const { termID } = importUndergraduateTimetable(state, data);
  assert.equal(termID, before.timetableTerms[0].id);
  assert.equal(state.timetableTerms.length, 1);
  const [term] = readTimetableTerms(state);
  assert.equal(term.name, data.name);
  assert.equal(term.sectionTimes.length, 11);
  assert.equal(term.weekCount, 18);
  assert.equal(shanghaiDayKey(term.weekOneMonday!), setup.monday);
  assert.equal(term.semesterTemplate, undefined);
  importUndergraduateTimetable(state, { ...data, name: '其他课程' });
  assert.equal(state.timetableTerms.length, 2);
  assert.equal(state.timetableTerms[1].weekOneMonday, undefined);
});

test('inheritance copies only global time rules and appearance, not tasks, script source or old calendar', () => {
  const source = initialSemester('秋季', setup);
  importUndergraduateTimetable(source, data);
  source.appearance = 'dark';
  const rule = defaultReminderRule(randomUUID());
  source.reminders = {
    enabled: false,
    rules: [
      { ...rule, kind: 'planDeadline', minutesBefore: 90, pythonSource: 'not for copying' },
      { ...defaultReminderRule(randomUUID()), courseID: randomUUID() },
      { ...defaultReminderRule(randomUUID()), kind: 'python', pythonSource: 'not for copying' },
      { ...defaultReminderRule(randomUUID()), kind: 'date', fireAt: 12 },
    ],
  };
  const current = initialSemester(
    '春季',
    { ...setup, monday: undefined, schedule: 'inherit', inheritPreferences: true },
    source,
  );
  const { enabled, rules } = readReminderSettings(current.reminders);
  assert.equal(enabled, false);
  assert.equal(rules.length, 1);
  assert.equal(rules[0].minutesBefore, 90);
  assert.notEqual(rules[0].id, rule.id.toUpperCase());
  assert.equal(current.appearance, 'dark');
  assert.equal(current.courses.length, 0);
  assert.equal(current.tasks.length, 0);
  assert.equal(current.timetableTerms[0].weekOneMonday, undefined);
  assert.equal(readTimetableTerms(current)[0].sectionTimes.length, 11);
  assert.doesNotMatch(JSON.stringify(current), /not for copying|数学/);
});

test('invalid semester settings are rejected before directory allocation', () => {
  assert.throws(() => initialSemester('春季', { ...setup, monday: '2026-09-01' }), /周一/);
  assert.throws(() => initialSemester('春季', { ...setup, monday: '2026-02-30' }));
  assert.throws(() => initialSemester('春季', { ...setup, weekCount: 61 }));
  assert.throws(() => initialSemester('春季', { ...setup, schedule: 'inherit' }), /作息/);
});
