import type { MinuteRange, scheduleTimeline } from './schedule-drag.ts';
import { validMinuteRange } from './schedule-drag.ts';
import { shanghaiDay, shanghaiDayKey } from './timetable.ts';
import { requiredText, textValue, assertID } from './model.ts';
import { normalizeHex } from './appearance.ts';

export interface QuickPlanInput {
  day: string;
  range: MinuteRange;
  title: string;
  location: string;
  colorHex: string;
  courseID?: string;
}

/** Swift ScheduleWeekTimeline.quickAddRange: full teaching period, otherwise 10-minute snap + one hour. */
export function quickPlanRange(
  y: number,
  timeline: ReturnType<typeof scheduleTimeline>,
): MinuteRange | undefined {
  const minute = timeline.minute(y, 10);
  if (minute == null) return;
  const period = timeline.times.find(
    (t) => y >= timeline.y(t.startMinute) && y < timeline.y(t.endMinute),
  );
  return period
    ? { start: period.startMinute, end: period.endMinute }
    : { start: minute, end: Math.min(1440, minute + 60) };
}

export function quickPlanValues(input: QuickPlanInput) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.day)) throw new Error('无效计划日期');
  const day = shanghaiDay(input.day + 'T00:00:00+08:00');
  if (shanghaiDayKey(day) !== input.day || !input.range || !validMinuteRange(input.range))
    throw new Error('无效计划时段');
  const colorHex = normalizeHex(input.colorHex);
  if (!colorHex) throw new Error('计划颜色须为六位 HEX 颜色');
  if (input.courseID) assertID(input.courseID);
  return {
    title: requiredText(input.title),
    location: textValue(input.location, 10000).trim(),
    colorHex,
    courseID: input.courseID,
    startsAt: day + input.range.start * 60,
    endsAt: day + input.range.end * 60,
    isAllDay: false,
    hasExecutionTime: true,
    completionRequired: false,
  };
}
