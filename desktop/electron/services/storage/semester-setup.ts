import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { SemesterSetup } from '../../../shared/api.ts';
import { emptyLibrary, type LibraryState } from '../../../shared/model.ts';
import { defaultReminderRule, readReminderSettings } from '../../../shared/reminders.ts';
import {
  shanghaiDay,
  undergraduateSectionTimes,
  type TimetableTerm,
} from '../../../shared/timetable.ts';
import { normalizeHex, transitionSettings } from '../../../shared/appearance.ts';
import { readTimetableTerms, validateTimetables } from '../course/timetable.ts';

export const semesterSetup = z
  .object({
    current: z.boolean(),
    monday: z.iso.date().optional(),
    weekCount: z.number().int().min(1).max(60),
    schedule: z.enum(['none', 'undergraduate', 'inherit']),
    inheritPreferences: z.boolean(),
  })
  .strict();

/** Create the initial index before the new workspace becomes visible. Never
 * carry over school logins, script sources, task/course IDs or old deadlines. */
export function initialSemester(name: string, input: SemesterSetup, source?: LibraryState) {
  const setup = semesterSetup.parse(input);
  const state = emptyLibrary();
  const term: TimetableTerm = {
    id: randomUUID().toUpperCase(),
    name,
    weekCount: setup.weekCount,
    weekOneMonday: setup.monday ? shanghaiDay(setup.monday + 'T00:00:00+08:00') : undefined,
    sectionTimes: [],
    meetings: [],
    cancellations: [],
    reschedules: [],
    semesterTemplate: true,
  };
  if (setup.schedule === 'undergraduate')
    term.sectionTimes = undergraduateSectionTimes.map((s) => ({ ...s }));
  if (setup.schedule === 'inherit') {
    const prior = source && readTimetableTerms(source).find((t) => t.sectionTimes.length);
    if (!prior) throw new Error('当前资料库没有可沿用的作息');
    term.sectionTimes = prior.sectionTimes.map(({ section, startMinute, endMinute }) => ({
      section,
      startMinute,
      endMinute,
    }));
  }
  if (setup.inheritPreferences) {
    if (!source) throw new Error('没有可继承设置的资料库');
    const { enabled, rules } = readReminderSettings(source.reminders);
    state.reminders = {
      enabled,
      rules: rules
        .filter(
          (r) => (r.kind === 'planStart' || r.kind === 'planDeadline') && !r.planID && !r.courseID,
        )
        .map(({ name, kind, enabled, minutesBefore, title, body, sound }) => ({
          ...defaultReminderRule(randomUUID().toUpperCase(), name),
          kind,
          enabled,
          minutesBefore,
          title,
          body,
          sound,
        })),
    };
    if (['light', 'dark', 'system'].includes(source.appearance))
      state.appearance = source.appearance;
    state.accentColor = normalizeHex(source.accentColor) ?? state.accentColor;
    state.appearanceTransition = transitionSettings(source.appearanceTransition);
    for (const key of ['showCourseBorders', 'showCourseSelectionEffect', 'animateWeekNavigation'])
      if (typeof source[key] === 'boolean') state[key] = source[key];
  }
  state.timetableTerms = [term];
  validateTimetables(state);
  return state;
}
