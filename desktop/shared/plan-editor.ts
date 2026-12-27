import { swiftNow, type SwiftDate } from './model.ts';
import { addPlanDays, swiftSeconds } from './plans.ts';
import { shanghaiDay, shanghaiDayKey } from './timetable.ts';

export type PlanPreset = 'timed' | 'unscheduled' | 'linked' | 'empty' | 'allDay';

/** Keep partial input editable, normalizing only complete, valid 24-hour times. */
export function planClock(value: string) {
  const match = /^([01]?\d|2[0-3])[:：]?([0-5]\d)$/.exec(value);
  return match ? match[1].padStart(2, '0') + ':' + match[2] : undefined;
}

export function planEditorSeconds(value: string) {
  const [date, time, extra] = value.split('T');
  const clock = time === undefined ? '00:00' : planClock(time);
  if (!date || !clock || extra !== undefined) throw new Error('请输入有效的北京时间');
  return swiftSeconds(date + 'T' + clock + ':00+08:00');
}

/** Editor defaults are in Shanghai time, independent of the computer's time zone. */
export function newPlanRange(
  input: {
    initialDate?: string;
    initialPreset?: PlanPreset;
    initialStart?: SwiftDate;
    initialEnd?: SwiftDate;
  },
  now = swiftNow(),
) {
  const today = shanghaiDayKey(now);
  const date = input.initialDate ?? today;
  const midnight = shanghaiDay(date + 'T00:00:00+08:00');
  let startsAt: number;
  if (input.initialStart != null) startsAt = swiftSeconds(input.initialStart);
  else if (input.initialPreset === 'allDay') startsAt = midnight;
  else if (input.initialPreset === 'empty') startsAt = midnight + 12 * 3600;
  else if (date === today) startsAt = midnight + (Math.floor((now - midnight) / 3600) + 1) * 3600;
  else startsAt = midnight + 9 * 3600;
  const endsAt =
    input.initialEnd != null
      ? swiftSeconds(input.initialEnd)
      : input.initialPreset === 'allDay'
        ? addPlanDays(startsAt, 1)
        : startsAt + 3600;
  return { startsAt, endsAt };
}
