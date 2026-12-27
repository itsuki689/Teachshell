import assert from 'node:assert/strict';
import test from 'node:test';
import { newPlanRange } from '../shared/plan-editor.ts';
import { swiftSeconds } from '../shared/plans.ts';

const time = (value: string) => swiftSeconds(value + ':00+08:00');
const range = (start: string, end: string) => ({ startsAt: time(start), endsAt: time(end) });

test('new plans start strictly at the next whole Shanghai hour and last an hour', () => {
  const morning = time('2026-12-31T09:13');
  const expected = range('2026-12-31T10:00', '2026-12-31T11:00');
  assert.deepEqual(newPlanRange({}, morning), expected);
  assert.deepEqual(
    newPlanRange({ initialDate: '2026-12-31', initialPreset: 'timed' }, morning),
    expected,
  );
  assert.deepEqual(newPlanRange({}, time('2026-12-31T09:00')), expected);
  assert.deepEqual(
    newPlanRange({}, time('2026-12-31T23:52')),
    range('2027-01-01T00:00', '2027-01-01T01:00'),
  );
});

test('a selected day, an all-day event, a reserved slot and a dragged range keep their intent', () => {
  const now = time('2026-12-31T23:50');
  const initialDate = '2027-01-03';
  assert.deepEqual(
    newPlanRange({ initialDate }, now),
    range('2027-01-03T09:00', '2027-01-03T10:00'),
  );
  assert.deepEqual(
    newPlanRange({ initialDate, initialPreset: 'allDay' }, now),
    range('2027-01-03T00:00', '2027-01-04T00:00'),
  );
  assert.deepEqual(
    newPlanRange({ initialDate, initialPreset: 'empty' }, now),
    range('2027-01-03T12:00', '2027-01-03T13:00'),
  );
  assert.deepEqual(
    newPlanRange(
      {
        initialDate,
        initialPreset: 'empty',
        initialStart: '2027-01-03T11:20:00+08:00',
        initialEnd: '2027-01-03T11:45:00+08:00',
      },
      now,
    ),
    range('2027-01-03T11:20', '2027-01-03T11:45'),
  );
});
