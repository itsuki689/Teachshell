import { dateMs, type LibraryState, type StudyTask } from './model.ts';
import {
  addPlanDays,
  isPlanOccurrenceAnchor,
  planAnchor,
  planCivilDays,
  planEvents,
  planIndexNear,
  planOccurrenceDate,
  planSnapshot,
  readPlan,
  swiftSeconds,
} from './plans.ts';
import { scheduleEvents, type ScheduleEvent, type ScheduleSelection } from './schedule.ts';
import { shanghaiDayKey } from './timetable.ts';

export const todaySelection: ScheduleSelection = {
  termID: '',
  courseID: '',
  query: '',
  filter: 'active',
  showsFixed: true,
  showsActivities: true,
};

interface TodayWindow {
  start: number;
  tomorrow: number;
  until: number;
}

interface Deadline {
  source: StudyTask;
  anchor: number;
  date: number;
}

// Seek from the end of the coming week instead of walking an unbounded
// history. A moved occurrence may originate on either side of the window.
function pendingOutsideToday(input: StudyTask, { start, tomorrow, until }: TodayWindow) {
  const result: Deadline[] = [];
  let latest: Deadline | undefined;
  function consider(source: StudyTask, anchor: number, task: StudyTask) {
    if (
      task.cancelledAt != null ||
      task.completedAt != null ||
      task.completionRequired === false ||
      task.deadline == null
    )
      return;
    const date = swiftSeconds(task.deadline);
    if (date < start && (!latest || date > latest.date)) latest = { source, anchor, date };
    if (date >= tomorrow && date < until) result.push({ source, anchor, date });
  }
  if (!input.repeatRule && !input.exceptions?.length) {
    if (
      input.deadline != null &&
      input.completedAt == null &&
      input.completionRequired !== false &&
      swiftSeconds(input.deadline) < until
    )
      consider(input, planAnchor(input), input);
  } else {
    // A selected occurrence depends only on its own exception. Don't clone
    // years of completion history for each candidate.
    const plan = readPlan(input),
      series = { ...plan, exceptions: [] };
    const base = planAnchor(series),
      rule = series.repeatRule;
    const changed = new Set<number>();
    for (const exception of plan.exceptions) {
      const anchor = swiftSeconds(exception.originalDate);
      changed.add(anchor);
      if (
        exception.cancelledAt != null ||
        (exception.completedAt != null && exception.completedOverride !== false) ||
        !isPlanOccurrenceAnchor(anchor, series)
      )
        continue;
      const source = { ...series, exceptions: [exception] };
      consider(source, anchor, planSnapshot(source, anchor));
    }
    if (
      rule &&
      series.deadline != null &&
      series.completedAt == null &&
      series.completionRequired &&
      rule.interval > 0
    ) {
      const edge = addPlanDays(until, -planCivilDays(base, series.deadline));
      const last = Math.min(edge, rule.until == null ? edge : swiftSeconds(rule.until));
      const index = Math.min(1_000_000, planIndexNear(last, base, rule) + 1);
      for (let i = index; i >= 0; i--) {
        const anchor = planOccurrenceDate(i, base, rule);
        if (anchor == null) break;
        if (changed.has(anchor) || !isPlanOccurrenceAnchor(anchor, series)) continue;
        const task = planSnapshot(series, anchor);
        consider(series, anchor, task);
        if (task.deadline != null && swiftSeconds(task.deadline) < start) break;
      }
    }
  }
  if (latest) result.push(latest);
  return result;
}

export function todayOverview(state: LibraryState, day: string) {
  const start = swiftSeconds(day + 'T00:00:00+08:00');
  const window = { start, tomorrow: addPlanDays(start, 1), until: addPlanDays(start, 8) };
  // Calendar visibility controls the agenda. Hidden plans still have due dates.
  const hidden = new Set<string>();
  const overdue: ScheduleEvent[] = [],
    upcoming: ScheduleEvent[] = [];
  const tasks = state.tasks
    .filter((t) => t.archivedAt == null && t.cancelledAt == null)
    .map((input) => {
      if (!input.showOnCalendar) hidden.add(input.id);
      const task = input.showOnCalendar ? input : { ...input, showOnCalendar: true };
      if (task.deadline != null || task.exceptions?.length) {
        for (const { source, anchor, date } of pendingOutsideToday(task, window)) {
          const candidates = scheduleEvents(
            shanghaiDayKey(date),
            { ...state, tasks: [source], timetableTerms: [] },
            todaySelection,
          );
          const event = candidates.find((e) => e.deadline && e.plan?.originalDate === anchor);
          if (event) (date < start ? overdue : upcoming).push(event);
        }
      }
      if (!task.exceptions?.length) return task;
      // A status-only change cannot move an event into today. Keep just
      // today's nominal anchors plus edits that might have moved to today.
      const series = readPlan(task);
      const nominal = planEvents(start, [{ ...series, exceptions: [] }]);
      series.exceptions = series.exceptions.filter(
        (e) =>
          e.details ||
          e.startsAt != null ||
          e.endsAt != null ||
          e.deadline != null ||
          nominal.some((item) => item.originalDate === swiftSeconds(e.originalDate)),
      );
      return series;
    });
  const events = scheduleEvents(day, { ...state, tasks }, todaySelection);
  const agenda = events.filter((e) => !e.deadline && (!e.plan || !hidden.has(e.plan.task.id)));
  const due = events.filter((e) => e.deadline);
  const progress = new Map<string, boolean>();
  for (const event of [...agenda, ...due]) {
    const plan = event.plan;
    if (plan?.task.completionRequired)
      progress.set(plan.task.id + '/' + plan.originalDate, event.completed);
  }
  overdue.sort((a, b) => b.date - a.date);
  upcoming.sort((a, b) => a.date - b.date);
  due.sort(
    (a, b) =>
      Number(a.completed) - Number(b.completed) ||
      Number(a.allDay) - Number(b.allDay) ||
      a.date - b.date,
  );
  return {
    agenda,
    due,
    overdue,
    upcoming,
    total: progress.size,
    completed: [...progress.values()].filter(Boolean).length,
  };
}

export function todayFocus({ agenda, due }: ReturnType<typeof todayOverview>, now: number) {
  const active = agenda.find(
    (e) =>
      !e.completed &&
      !e.allDay &&
      e.endDate != null &&
      dateMs(e.date) <= now &&
      now < dateMs(e.endDate),
  );
  if (active) return { event: active, label: '进行中' };
  const next = [...agenda, ...due]
    .filter(
      (e) =>
        !e.completed && !e.allDay && (!e.meeting || e.endDate != null) && dateMs(e.date) >= now,
    )
    .sort((a, b) => a.date - b.date)[0];
  if (next) return { event: next, label: next.deadline ? '下一项截止' : '接下来' };
  const pending = [...due, ...agenda].find(
    (e) => !e.completed && (e.allDay || (e.meeting && e.endDate == null)),
  );
  if (pending) return { event: pending, label: pending.deadline ? '今日截止' : '今日安排' };
}
