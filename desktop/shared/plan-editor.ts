import { swiftNow, type SwiftDate } from './model.ts';
import { addPlanDays, swiftSeconds } from './plans.ts';
import { shanghaiDay, shanghaiDayKey } from './timetable.ts';

export type PlanPreset = 'timed' | 'unscheduled' | 'linked' | 'empty' | 'allDay';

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
