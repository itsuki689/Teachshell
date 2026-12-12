import { assertID, dateMs, SWIFT_EPOCH_MS, textValue } from './model.ts';
import type { DeadlineReminder, LibraryState, SwiftDate } from './model.ts';
import type { PlanException } from './plans.ts';
import { scheduleEvents } from './schedule.ts';
import { meetingTimeRange, shanghaiDayKey } from './timetable.ts';

export interface ReminderRule {
  id: string;
  name: string;
  enabled: boolean;
  kind: 'planStart' | 'planDeadline' | 'date' | 'python';
  minutesBefore: number;
  courseID?: string;
  planID?: string;
  fireAt?: SwiftDate;
  repeatMinutes: number;
  title: string;
  body: string;
  sound: boolean;
  pythonSource: string;
  pythonExecutable: string;
  checkIntervalSeconds: number;
  cooldownSeconds: number;
  [key: string]: unknown;
}
export interface ReminderSettings {
  enabled: boolean;
  rules: ReminderRule[];
  [key: string]: unknown;
}
/** The occurrence anchor survives an individual reschedule. Never parse a display title or date. */
export interface ReminderTarget {
  libraryID: string;
  planID: string;
  originalDate: number;
}
export interface ScheduledReminder {
  plan?: Omit<ReminderTarget, 'libraryID'>;
  /** Actual deadline in Unix milliseconds, including the 23:59 all-day convention. */
  deadlineAt?: number;
  id: string;
  ruleID: string;
  fireAt: SwiftDate;
  title: string;
  body: string;
  sound: boolean;
}
// This source lives on the plan. It cannot collide with user-defined rule UUIDs.
export const CUSTOM_DEADLINE_SOURCE = 'customDeadline';
export interface ReminderDispatch {
  id: string;
  title: string;
  attemptedAt: number;
  scheduledAt: SwiftDate;
  catchUp: boolean;
  state: 'requested' | 'accepted' | 'failed' | 'clicked' | 'suppressed';
  reason?: string;
}
export interface ReminderStatus {
  history?: ReminderDispatch[];
  historyError?: string;
  supported: boolean;
  status: string;
  upcoming: ScheduledReminder[];
  ruleStatus: Record<string, string>;
}
export interface ReminderPythonResult {
  trigger: boolean;
  key?: string;
  title?: string;
  body?: string;
}
export function defaultReminderRule(id: string, name = '新提醒'): ReminderRule {
  return {
    id,
    name,
    enabled: true,
    kind: 'planStart',
    minutesBefore: 30,
    repeatMinutes: 0,
    title: '',
    body: '',
    sound: true,
    pythonSource: '',
    pythonExecutable: '/usr/bin/python3',
    checkIntervalSeconds: 60,
    cooldownSeconds: 1800,
  };
}
export function validateReminderRule(value: unknown): ReminderRule {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('无效提醒规则');
  const rule = { ...defaultReminderRule('', ''), ...value } as ReminderRule;
  assertID(rule.id);
  rule.id = rule.id.toUpperCase();
  rule.name = textValue(rule.name, 200).trim();
  if (!rule.name || !['planStart', 'planDeadline', 'date', 'python'].includes(rule.kind))
    throw new Error('请填写规则名称和触发条件');
  textValue(rule.title, 500);
  textValue(rule.body, 4000);
  textValue(rule.pythonSource, 200000);
  textValue(rule.pythonExecutable, 4096);
  if (new TextEncoder().encode(rule.pythonSource).length > 200000)
    throw new Error('Python 源码不能超过 200 KB');
  if (typeof rule.enabled !== 'boolean' || typeof rule.sound !== 'boolean')
    throw new Error('无效提醒开关');
  for (const [value, min, max] of [
    [rule.minutesBefore, -10080, 10080],
    [rule.repeatMinutes, 0, 525600],
    [rule.checkIntervalSeconds, 30, 86400],
    [rule.cooldownSeconds, 0, 31536000],
  ])
    if (!Number.isInteger(value) || value < min || value > max)
      throw new Error('提醒时间超出范围：提前／延后最多 7 天，检查间隔 30–86400 秒');
  for (const key of ['courseID', 'planID'] as const) {
    if (rule[key]) {
      assertID(rule[key]);
      rule[key] = rule[key]!.toUpperCase();
    } else delete rule[key];
  }
  if (rule.fireAt != null) dateMs(rule.fireAt);
  if (rule.kind === 'date' && rule.fireAt == null) throw new Error('请设置提醒时间');
  if (
    rule.kind === 'python' &&
    (!rule.pythonSource.trim() || !/^(\/|[A-Za-z]:[\\/])/.test(rule.pythonExecutable))
  )
    throw new Error('请填写 Python 源码和解释器的绝对路径');
  return rule;
}
export function readReminderSettings(value: unknown): ReminderSettings {
  if (value === undefined)
    return {
      enabled: true,
      rules: [
        defaultReminderRule('A4F32200-97BA-4DD7-A1CB-000000000030', '提前 30 分钟'),
        {
          ...defaultReminderRule('A4F32200-97BA-4DD7-A1CB-000000000000', '开始时'),
          minutesBefore: 0,
        },
        {
          ...defaultReminderRule('A4F32200-97BA-4DD7-A1CB-00000000DD30', '截止前 30 分钟'),
          kind: 'planDeadline',
        },
      ],
    };
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('无效提醒设置');
  const input = value as ReminderSettings;
  if (typeof input.enabled !== 'boolean' || !Array.isArray(input.rules) || input.rules.length > 100)
    throw new Error('最多支持 100 条提醒规则');
  const rules = input.rules.map(validateReminderRule);
  if (new Set(rules.map((rule) => rule.id)).size !== rules.length)
    throw new Error('提醒规则编号重复');
  return { ...input, rules };
}
export function reminderSummary(rule: ReminderRule): string {
  if (rule.kind === 'python')
    return `每 ${rule.checkIntervalSeconds} 秒检查 · 冷却 ${rule.cooldownSeconds} 秒`;
  if (rule.kind === 'date')
    return (
      (rule.fireAt == null
        ? '尚未设置时间'
        : new Date(dateMs(rule.fireAt)).toLocaleString('zh-CN', {
            timeZone: 'Asia/Shanghai',
            hour12: false,
          })) + (rule.repeatMinutes ? ` · 每 ${rule.repeatMinutes} 分钟` : ' · 仅一次')
    );
  const deadline = rule.kind === 'planDeadline';
  const label = deadline ? '截止' : '开始';
  return (
    (rule.planID
      ? '指定计划'
      : rule.courseID
        ? '指定课程的计划'
        : deadline
          ? '所有计划'
          : '所有计划与课表') +
    (rule.minutesBefore === 0
      ? ` · ${label}时`
      : ` · ${label}${rule.minutesBefore > 0 ? '前' : '后'} ${Math.abs(rule.minutesBefore)} 分钟`)
  );
}
// Python conditions retain their start-only input, even when deadline rules are enabled.
export function reminderOccurrences(
  state: LibraryState,
  from: number,
  through: number,
  includeDeadlines = false,
) {
  const values = new Map<
    string,
    {
      id: string;
      planID?: string;
      originalDate?: number;
      courseID?: string;
      title: string;
      at: number;
      deadline: boolean;
      deadlineReminder?: DeadlineReminder;
      location: string;
    }
  >();
  if (
    !Number.isFinite(from) ||
    !Number.isFinite(through) ||
    through < from ||
    through - from > 90 * 86400000
  )
    return [];
  const visible = {
    ...state,
    tasks: state.tasks.map((task) => ({ ...task, showOnCalendar: true })),
  };
  const first = Date.parse(shanghaiDayKey(new Date(from).toISOString()) + 'T00:00:00+08:00');
  for (let day = first; day <= through; day += 86400000) {
    const events = scheduleEvents(shanghaiDayKey(new Date(day).toISOString()), visible, {
      termID: '',
      courseID: '',
      filter: 'active',
      showsFixed: true,
      showsActivities: true,
      query: '',
    });
    for (const event of events) {
      if (event.meeting && !meetingTimeRange(event.meeting.meeting, event.term!.sectionTimes))
        continue;
      if (
        (event.deadline && !includeDeadlines) ||
        event.completed ||
        event.plan?.task.cancelledAt != null ||
        event.plan?.task.archivedAt != null
      )
        continue;
      const instant = event.plan && !event.deadline ? event.plan.task.startsAt : event.date;
      const at = event.allDay
        ? Date.parse(
            shanghaiDayKey(instant) + (event.deadline ? 'T23:59:00+08:00' : 'T00:00:00+08:00'),
          )
        : dateMs(instant);
      if (at < from || at > through) continue;
      values.set(event.id, {
        id: event.id,
        planID: event.plan?.task.id,
        originalDate: event.plan?.originalDate,
        courseID: event.plan?.task.courseID ?? event.meeting?.meeting.courseID,
        title: event.title,
        at,
        deadline: event.deadline,
        deadlineReminder: event.deadline ? event.plan?.task.deadlineReminder : undefined,
        location: event.location,
      });
    }
  }
  return [...values.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}
function longestCustomAdvance(state: LibraryState) {
  let longest = -1;
  for (const task of state.tasks) {
    if (typeof task.deadlineReminder === 'number')
      longest = Math.max(longest, task.deadlineReminder);
    for (const exception of (task.exceptions ?? []) as PlanException[]) {
      const minutes = exception.details?.deadlineReminder;
      if (typeof minutes === 'number') longest = Math.max(longest, minutes);
    }
  }
  return longest;
}
export function upcomingReminders(
  state: LibraryState,
  now = Date.now(),
  limit = 60,
): ScheduledReminder[] {
  return projectReminders(state, now, limit);
}

/**
 * Rebuild from live plans on startup, workspace changes and after sleep. The normal
 * preview stays future-only. A missed advance alert remains useful until the deadline;
 * late alerts and non-deadline events keep the short delivery grace period.
 */
export function pendingReminders(
  state: LibraryState,
  now: number,
  previous: ReadonlySet<string>,
): ScheduledReminder[] {
  return projectReminders(state, now, 60, previous);
}

function catchUpBody(deadline: number, now: number, detail: string) {
  const remaining = Math.ceil((deadline - now) / 60000);
  let timing = remaining ? `距截止还有 ${remaining} 分钟` : '现在截止';
  if (remaining > 60)
    timing =
      '截止时间 ' +
      new Date(deadline).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
  return ['补提醒', timing, detail].filter(Boolean).join(' · ');
}

function projectReminders(
  state: LibraryState,
  now: number,
  limit: number,
  previous?: ReadonlySet<string>,
): ScheduledReminder[] {
  const settings = readReminderSettings(state.reminders);
  if (!settings.enabled) return [];
  const rules = settings.rules.filter((rule) => rule.enabled && rule.kind !== 'python');
  // Expand even when no global deadline rule exists. Actual offsets come from each occurrence.
  const customAdvance = longestCustomAdvance(state);
  if (customAdvance >= 0)
    rules.push({
      ...defaultReminderRule(CUSTOM_DEADLINE_SOURCE),
      kind: 'planDeadline',
      minutesBefore: customAdvance,
    });
  // The background semester only needs the next few scheduler ticks. Avoid
  // rendering 30 days of recurrences for it every 15 seconds.
  const onlyDeadlines = previous && rules.every((rule) => rule.kind === 'planDeadline');
  const end = now + (onlyDeadlines ? 60000 : 30 * 86400000);
  const from = previous ? now - 60000 : now;
  const offsets = rules
    .filter((r) => r.kind === 'planStart' || r.kind === 'planDeadline')
    .map((r) => r.minutesBefore * 60000);
  const events = offsets.length
    ? reminderOccurrences(
        state,
        from + Math.min(0, ...offsets),
        end + Math.max(0, ...offsets),
        rules.some((r) => r.kind === 'planDeadline'),
      )
    : [];
  const values: ScheduledReminder[] = [];
  const due: ScheduledReminder[] = [];
  const missed = new Map<string, ScheduledReminder>();
  // A plan can also match its course and the global rule. For the same
  // occurrence and instant, prefer the most specific enabled notification.
  const deadlineSlots = new Set<string>();
  const specificity = (r: ReminderRule) => (r.planID ? 2 : 0) + (r.courseID ? 1 : 0);
  rules.sort((a, b) => specificity(b) - specificity(a));
  for (const rule of rules) {
    function append(
      ms: number,
      key: string,
      title: string,
      body: string,
      event?: (typeof events)[number],
    ) {
      if (ms <= now && !previous) return;
      const item: ScheduledReminder = {
        id: `${rule.id}-${key}-${ms}`,
        ruleID: rule.id,
        fireAt: (ms - SWIFT_EPOCH_MS) / 1000,
        title: rule.title || title,
        body: rule.body || body,
        sound: rule.sound,
      };
      if (event?.planID && event.originalDate != null)
        item.plan = { planID: event.planID, originalDate: event.originalDate };
      if (event?.deadline) item.deadlineAt = event.at;
      if (ms > now) values.push(item);
      else if (event?.deadline && (event.at >= now || ms >= from)) {
        // One catch-up per occurrence, even if several advance rules elapsed in sleep.
        const old = missed.get(key);
        if (!old || dateMs(old.fireAt) < ms) {
          if (ms < from) item.body = catchUpBody(event.at, now, rule.body || event.location);
          missed.set(key, item);
        }
      } else if (ms >= from && previous?.has(item.id)) due.push(item);
    }
    if (rule.kind === 'planStart' || rule.kind === 'planDeadline')
      for (const event of events) {
        if (
          (rule.kind === 'planDeadline') !== event.deadline ||
          event.deadlineReminder === 'off' ||
          (rule.id === CUSTOM_DEADLINE_SOURCE) !== (event.deadlineReminder !== undefined) ||
          (rule.courseID && rule.courseID !== event.courseID) ||
          (rule.planID && rule.planID !== event.planID)
        )
          continue;
        const minutes = event.deadlineReminder ?? rule.minutesBefore;
        const at = event.at - minutes * 60000;
        if (at > end) continue;
        if (event.deadline) {
          const slot = event.id + '/' + at;
          if (deadlineSlots.has(slot)) continue;
          deadlineSlots.add(slot);
        }
        const action = event.deadline ? '截止' : '开始';
        const timing =
          minutes === 0
            ? `现在${action}`
            : minutes > 0
              ? `将在 ${minutes} 分钟后${action}`
              : `已${action} ${-minutes} 分钟`;
        append(
          at,
          event.id,
          event.title,
          timing + (event.location ? ' · ' + event.location : ''),
          event,
        );
      }
    else if (rule.kind === 'date' && rule.fireAt != null) {
      const first = dateMs(rule.fireAt),
        interval = rule.repeatMinutes * 60000;
      if (!interval) append(first, 'date', rule.name, '到设定的提醒时间了');
      else {
        const index = Math.max(0, Math.floor((from - first) / interval) + 1);
        for (let i = 0; i < limit; i++)
          append(first + (index + i) * interval, 'date', rule.name, '到设定的提醒时间了');
      }
    }
  }
  const byTime = (a: ScheduledReminder, b: ScheduledReminder) =>
    dateMs(a.fireAt) - dateMs(b.fireAt) || a.id.localeCompare(b.id);
  const future = values.sort(byTime).slice(0, Math.max(0, limit));
  if (!previous) return future;
  return [...due, ...missed.values()].sort(byTime).concat(future);
}
