import { dateMs } from './model.ts';
import type { StudyTask } from './model.ts';
import { readPlan } from './plans.ts';
import { shanghaiDay } from './timetable.ts';

/** Reserve one detail line before allowing a long title to consume the card. */
export function scheduleTitleLines(height: number) {
  const inset = height < 24 ? 0 : 10;
  return Math.max(1, Math.min(4, Math.floor((height - inset - (height >= 48 ? 16 : 0)) / 16)));
}
export function planIsOverdue(task: StudyTask, now = Date.now()) {
  const plan = readPlan(task);
  if (
    !plan.completionRequired ||
    plan.completedAt != null ||
    plan.cancelledAt != null ||
    plan.deadline == null
  )
    return false;
  return plan.deadlineIsAllDay
    ? shanghaiDay(plan.deadline) < shanghaiDay(new Date(now).toISOString())
    : dateMs(plan.deadline) < now;
}
export function planExecutionLabel(task: StudyTask) {
  const plan = readPlan(task);
  if (!plan.hasExecutionTime) return '待安排';
  return new Date(dateMs(plan.startsAt)).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
    ...(plan.isAllDay ? {} : { hour: '2-digit', minute: '2-digit' }),
  });
}
