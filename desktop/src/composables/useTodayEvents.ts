import { computed, toRaw } from 'vue';
import { dateMs } from '../../shared/model';
import type { ScheduleEvent } from '../../shared/schedule';
import { shanghaiDayKey } from '../../shared/timetable';
import { todayFocus, todayOverview } from '../../shared/today';
import { useLibrary } from '../stores/library';
import { useStudyDay } from './useStudyDay';

export interface TodayEntry {
  event: ScheduleEvent;
  time: string;
  details: string;
  late: boolean;
  courseID?: string;
  countdown?: string;
}

export interface TodayGroup {
  id: string;
  title: string;
  empty: string;
  entries: TodayEntry[];
}

export function useTodayEvents() {
  const store = useLibrary();
  const { day, now } = useStudyDay();
  const dateLabel = computed(() =>
    new Date(now.value).toLocaleDateString('zh-CN', {
      timeZone: 'Asia/Shanghai',
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    }),
  );
  const overview = computed(() => todayOverview(toRaw(store.state), day.value));
  const nextClass = computed(() =>
    overview.value.agenda.find(
      (e) => e.meeting && e.endDate != null && dateMs(e.date) >= now.value,
    ),
  );
  function countdown(event: ScheduleEvent) {
    const minutes = Math.ceil((dateMs(event.date) - now.value) / 60000);
    return minutes <= 0
      ? '现在上课'
      : minutes < 60
        ? minutes + ' 分钟后上课'
        : Math.floor(minutes / 60) +
          ' 小时' +
          (minutes % 60 ? ' ' + (minutes % 60) + ' 分钟' : '') +
          '后上课';
  }
  const courseNames = computed(() => new Map(store.state.courses.map((c) => [c.id, c.name])));
  function details(event: ScheduleEvent) {
    const task = event.plan?.task;
    const course = task?.courseID && courseNames.value.get(task.courseID);
    return [
      event.meeting?.rescheduleID ? '调课' : '',
      event.meeting?.meeting.teacher || course || task?.courseNameSnapshot,
      event.location,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  function timeLabel(event: ScheduleEvent) {
    const date = shanghaiDayKey(event.date);
    if (!event.deadline || date === day.value) return event.time;
    const label = date.slice(0, 4) === day.value.slice(0, 4) ? date.slice(5) : date;
    return event.allDay ? label : label + ' ' + event.time.split(' ')[0];
  }
  function isLate(event: ScheduleEvent) {
    return (
      event.plan?.task.completionRequired &&
      event.deadline &&
      !event.completed &&
      (event.allDay ? shanghaiDayKey(event.date) < day.value : dateMs(event.date) < now.value)
    );
  }
  function courseID(event: ScheduleEvent) {
    const id = event.meeting?.meeting.courseID ?? event.plan?.task.courseID;
    if (id && courseNames.value.has(id)) return id;
  }

  function entry(event: ScheduleEvent): TodayEntry {
    return {
      event,
      time: timeLabel(event),
      details: details(event),
      late: !!isLate(event),
      courseID: courseID(event),
      countdown: event.id === nextClass.value?.id ? countdown(event) : undefined,
    };
  }

  const focus = computed(() => {
    const next = todayFocus(overview.value, now.value);
    if (next) return { ...entry(next.event), label: next.label };
    // Keep missed work visible when there are no more events today.
    const late = overview.value.due.find(isLate) ?? overview.value.overdue[0];
    return late ? { ...entry(late), label: '已逾期' } : undefined;
  });
  const columns = computed<TodayGroup[][]>(() => {
    const { agenda, due, overdue, upcoming } = overview.value;
    return [
      [
        {
          id: 'agenda',
          title: '今日日程',
          entries: agenda.map(entry),
          empty: '今天没有课程或日程',
        },
      ],
      [
        { id: 'due', title: '今日截止', entries: due.map(entry), empty: '今天没有截止事项' },
        { id: 'overdue', title: '已逾期', entries: overdue.map(entry), empty: '没有往日逾期任务' },
        {
          id: 'upcoming',
          title: '未来 7 天截止',
          entries: upcoming.map(entry),
          empty: '未来 7 天没有待交任务',
        },
      ],
    ];
  });

  return { day, dateLabel, courseNames, overview, focus, columns };
}
