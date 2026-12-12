import { dateMs, type AssignmentProgress, type StudyTask } from './model.ts';
import {
  addPlanDays,
  isPlanOccurrenceAnchor,
  planAnchor,
  planCivilDays,
  planIndexNear,
  planOccurrenceDate,
  planSnapshot,
  readPlan,
  swiftSeconds,
  type Plan,
  type PlanOccurrence,
  type PlanDetails,
} from './plans.ts';
import { shanghaiDayKey } from './timetable.ts';

export const assignmentLabels = {
  notStarted: '未开始',
  working: '进行中',
  ready: '已完成待提交',
  complete: '已提交',
} as const;
export type AssignmentStatus = AssignmentProgress | 'complete';
export function assignmentStatus(task: StudyTask): AssignmentStatus {
  return task.completedAt == null ? (task.assignmentProgress ?? 'notStarted') : 'complete';
}

// A normal series may contain a single occurrence edited into an assignment.
// Its parent completion would otherwise leak into that occurrence on restore.
export function includesAssignment(task: StudyTask): boolean {
  return (
    task.kind === '作业' ||
    (Array.isArray(task.exceptions) &&
      task.exceptions.some((e) => {
        const details = e?.details as PlanDetails | undefined;
        return (
          details?.kind === '作业' &&
          (details.overriddenFields == null ||
            (Array.isArray(details.overriddenFields) && details.overriddenFields.includes('kind')))
        );
      }))
  );
}

export function assignmentDeadline(task: Plan) {
  if (task.deadline == null) return Infinity;
  return task.deadlineIsAllDay
    ? Date.parse(shanghaiDayKey(task.deadline) + 'T23:59:59.999+08:00')
    : dateMs(task.deadline);
}

export function assignmentRows(tasks: StudyTask[], day: string, onlyReady = false) {
  const start = swiftSeconds(day + 'T00:00:00+08:00');
  const end = addPlanDays(start, 31);
  const rows: PlanOccurrence[] = [];
  function add(task: Plan, anchor: number) {
    if (
      task.kind !== '作业' ||
      task.cancelledAt != null ||
      (onlyReady && assignmentStatus(task) !== 'ready')
    )
      return;
    const due = task.deadline != null;
    rows.push({
      id: task.id + '/' + anchor,
      task,
      originalDate: anchor,
      date: swiftSeconds(task.deadline ?? task.startsAt),
      isDeadline: due,
      isAllDay: due ? task.deadlineIsAllDay : task.isAllDay,
      isFixed: due || task.origin === 'fixed',
      origin: due ? 'fixed' : task.origin,
    });
  }
  for (const input of tasks) {
    if (input.archivedAt != null || input.cancelledAt != null) continue;
    if (!input.repeatRule) {
      if (input.kind === '作业') add(readPlan(input), planAnchor(input));
      continue;
    }
    if (input.kind !== '作业' && !input.exceptions?.length) continue;
    const { exceptions, ...base } = readPlan(input);
    const series = { ...base, exceptions: [] };
    const rule = series.repeatRule!;
    // Keep submissions, in-progress work and moved instances, including those
    // outside the rolling window. Never copy a series' full history per row.
    const changed = new Set<number>();
    for (const exception of exceptions) {
      const anchor = swiftSeconds(exception.originalDate);
      changed.add(anchor);
      if (onlyReady && (exception.assignmentProgress ?? series.assignmentProgress) !== 'ready')
        continue;
      if (isPlanOccurrenceAnchor(anchor, series))
        add(planSnapshot({ ...series, exceptions: [exception] }, anchor), anchor);
    }
    if (series.kind !== '作业' || (onlyReady && series.assignmentProgress !== 'ready')) continue;
    const origin = planAnchor(series);
    const offset = planCivilDays(origin, series.deadline ?? series.startsAt);
    const edge = addPlanDays(start, -offset);
    const pivot = Math.max(0, planIndexNear(edge, origin, rule) - 1);
    // Never walk unbounded repeats from the original start. Show the latest
    // earlier nominal instance and the next month, or the next distant one.
    let previous: { task: Plan; anchor: number } | undefined;
    let upcoming = false;
    const last =
      rule.until == null ? 1_000_000 : Math.min(1_000_000, planIndexNear(rule.until, origin, rule));
    for (let index = Math.min(pivot - 1, last); index >= 0; index--) {
      const anchor = planOccurrenceDate(index, origin, rule);
      if (anchor == null || changed.has(anchor) || !isPlanOccurrenceAnchor(anchor, series))
        continue;
      const snapshot = planSnapshot(series, anchor);
      if (swiftSeconds(snapshot.deadline ?? snapshot.startsAt) >= start) break;
      previous = { task: snapshot, anchor };
      break;
    }
    for (let index = pivot; index <= last; index++) {
      const anchor = planOccurrenceDate(index, origin, rule);
      if (anchor == null || !isPlanOccurrenceAnchor(anchor, series)) break;
      if (changed.has(anchor)) continue;
      const snapshot = planSnapshot(series, anchor);
      const time = swiftSeconds(snapshot.deadline ?? snapshot.startsAt);
      if (time >= end && upcoming) break;
      if (time < start) previous = { task: snapshot, anchor };
      else {
        add(snapshot, anchor);
        upcoming = true;
      }
    }
    if (previous) add(previous.task, previous.anchor);
  }
  return rows.sort(
    (a, b) =>
      Number(a.task.completedAt != null) - Number(b.task.completedAt != null) ||
      assignmentDeadline(a.task) - assignmentDeadline(b.task) ||
      a.date - b.date ||
      a.task.title.localeCompare(b.task.title, 'zh'),
  );
}
