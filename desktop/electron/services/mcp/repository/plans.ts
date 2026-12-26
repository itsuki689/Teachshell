import {
  dateMs,
  SWIFT_EPOCH_MS,
  type LibraryState,
  type StudyTask,
  type SwiftDate,
} from '../../../../shared/model.ts';
import {
  isPlanOccurrenceAnchor,
  planAnchor,
  planIndexNear,
  planOccurrenceDate,
  readPlan,
} from '../../../../shared/plans.ts';
import { planRevision } from './revisions.ts';
import { civil, hex, iso, lookup, type Args } from './values.ts';

export function planDTO(input: StudyTask, summary = false): Args {
  const p = readPlan(input),
    rule = p.repeatRule;
  const dto: Args = {
    id: p.id,
    revision: planRevision(input),
    title: p.title,
    kind: p.kind,
    course_id: p.courseID ?? null,
    has_execution_time: p.hasExecutionTime,
    starts_at: p.hasExecutionTime ? iso(p.startsAt) : null,
    ends_at: iso(p.endsAt),
    deadline: iso(p.deadline),
    completed_at: iso(p.completedAt),
    cancelled_at: iso(p.cancelledAt),
    archived_at: iso(p.archivedAt),
    repeat_rule: rule
      ? {
          frequency: rule.frequency,
          interval: rule.interval,
          until: rule.until == null ? null : civil(rule.until as SwiftDate),
        }
      : null,
  };
  if (!summary)
    Object.assign(dto, {
      content: p.content,
      location: p.location,
      material_ids: p.materialIDs,
      is_all_day: p.isAllDay,
      deadline_is_all_day: p.deadlineIsAllDay,
      show_in_month: p.showInMonth,
      completion_required: p.completionRequired,
      origin: p.origin,
      color_hex: p.colorHex ?? null,
    });
  return dto;
}
function instant(value: unknown): number {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/.test(value)
  )
    throw new Error('时间必须为带时区的 RFC3339');
  const [year, month, day, hour, minute, second] = value.slice(0, 19).split(/[-T:]/).map(Number);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > new Date(Date.UTC(year, month, 0)).getUTCDate() ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    throw new Error('无效日期');
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error('无效日期');
  return (ms - SWIFT_EPOCH_MS) / 1000;
}
export function day(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new Error('日期必须为有效的 YYYY-MM-DD');
  let result: number;
  try {
    result = instant(value + 'T00:00:00+08:00');
  } catch {
    throw new Error('日期必须为有效的 YYYY-MM-DD');
  }
  if (civil(result) !== value) throw new Error('日期必须为有效的 YYYY-MM-DD');
  return result;
}
export function occurrence(args: Args, parent: StudyTask): number | undefined {
  if (args.original_date === undefined) return;
  const wanted = day(args.original_date),
    p = readPlan(parent),
    base = planAnchor(p),
    result = p.repeatRule
      ? planOccurrenceDate(planIndexNear(wanted, base, p.repeatRule), base, p.repeatRule)
      : base;
  if (result === undefined || civil(result) !== civil(wanted) || !isPlanOccurrenceAnchor(result, p))
    throw new Error('original_date 不是这组计划的原始发生日期');
  return result;
}
export function patchPlan(s: LibraryState, p: StudyTask, fields: Args): StudyTask {
  const next = structuredClone(p);
  for (const key of ['title', 'content', 'kind', 'location'] as const)
    if (key in fields)
      next[key] = key === 'content' ? String(fields[key]) : String(fields[key]).trim();
  const flags = {
    has_execution_time: 'hasExecutionTime',
    is_all_day: 'isAllDay',
    deadline_is_all_day: 'deadlineIsAllDay',
    show_in_month: 'showInMonth',
    completion_required: 'completionRequired',
  } as const;
  for (const [source, target] of Object.entries(flags))
    if (source in fields) (next as Record<string, unknown>)[target] = fields[source];
  if ('course_id' in fields)
    next.courseID =
      fields.course_id === null ? undefined : lookup(s.courses, fields.course_id, '课程').id;
  if ('material_ids' in fields)
    next.materialIDs = (fields.material_ids as unknown[]).map(
      (value) => lookup(s.materials, value, '资料').id,
    );
  if (new Set(next.materialIDs).size !== next.materialIDs.length)
    throw new Error('关联资料不能重复');
  if ('starts_at' in fields) {
    next.startsAt = instant(fields.starts_at);
    if (!('has_execution_time' in fields)) next.hasExecutionTime = true;
  }
  if ('ends_at' in fields)
    next.endsAt = fields.ends_at === null ? undefined : instant(fields.ends_at);
  if ('deadline' in fields)
    next.deadline = fields.deadline === null ? undefined : instant(fields.deadline);
  if (!next.hasExecutionTime) next.endsAt = undefined;
  if ('color_hex' in fields)
    next.colorHex = fields.color_hex === null ? undefined : hex(fields.color_hex);
  if ('origin' in fields) next.origin = fields.origin as 'activity' | 'fixed';
  if ('repeat_rule' in fields) {
    const rule = fields.repeat_rule as Args | null;
    next.repeatRule =
      rule === null
        ? undefined
        : {
            frequency: rule.frequency,
            interval: rule.interval ?? 1,
            ...(rule.until == null ? {} : { until: day(rule.until) }),
          };
  }
  next.showOnCalendar = true;
  if (
    next.hasExecutionTime &&
    next.endsAt !== undefined &&
    (dateMs(next.endsAt) < dateMs(next.startsAt) ||
      dateMs(next.endsAt) - dateMs(next.startsAt) > 3660 * 86400000)
  )
    throw new Error('执行时间范围无效');
  return next;
}
