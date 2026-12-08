import { computed, ref, watch, onUnmounted } from 'vue';
import { dateMs, SWIFT_EPOCH_MS } from '../../shared/model';
import { scheduleWeekDays, shiftScheduleDay } from '../../shared/schedule';
import {
  shanghaiDay,
  meetingTimeRange,
  isScheduled,
  type TimetableOccurrence,
} from '../../shared/timetable';
import {
  scheduleTimeline,
  timelineLanes,
  validMinuteRange,
  type MinuteRange,
} from '../../shared/schedule-drag';
import type { PlanOccurrence } from '../../shared/plans';
import { useScheduleMotion } from './useScheduleMotion';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';
import type { ScheduleCalendar } from './useScheduleCalendar';

export interface TimelineEvent {
  id: string;
  title: string;
  location: string;
  color: string;
  date: number;
  range: MinuteRange;
  fixed: boolean;
  completed?: boolean;
  virtualMeetingID?: string;
  clipped?: boolean;
  course?: TimetableOccurrence;
  plan?: PlanOccurrence;
}

export function useWeekTimeline({
  term,
  week,
  displayDay,
  scheduleMode,
  undatedWeek,
  filters,
  eventsOn,
  selectedEventID,
}: ScheduleCalendar) {
  const store = useLibrary();
  const ui = useWorkspaceUI();
  const viewportHeight = ref(600),
    grid = ref<HTMLElement>(),
    timelineBody = ref<HTMLElement>(),
    scroll = ref<HTMLElement>();
  const eventMotion = useScheduleMotion(scroll);
  let viewportObserver: ResizeObserver | undefined;
  watch(
    timelineBody,
    (element) => {
      viewportObserver?.disconnect();
      if (element) {
        viewportHeight.value = element.clientHeight;
        viewportObserver = new ResizeObserver(() => {
          viewportHeight.value = element.clientHeight;
        });
        viewportObserver.observe(element);
      }
    },
    { flush: 'post' },
  );
  onUnmounted(() => viewportObserver?.disconnect());
  const floatingMeetings = computed(() =>
    filters.value.showsFixed && filters.value.filter === 'active'
      ? (term.value?.meetings ?? []).filter(
          (m) =>
            (!filters.value.courseID || m.courseID === filters.value.courseID) &&
            filters.value.query
              .toLocaleLowerCase()
              .split(/\s+/)
              .filter(Boolean)
              .every((word) =>
                [m.title, m.teacher, m.classroom].join(' ').toLocaleLowerCase().includes(word),
              ),
        )
      : [],
  );
  const makeDays = (date: string) =>
    scheduleWeekDays(date).map((key, i) => {
      const day = undatedWeek.value ? undefined : shanghaiDay(key + 'T00:00:00+08:00');
      const entries = day === undefined ? [] : eventsOn(key);
      return {
        weekday: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][i],
        day,
        key: day === undefined ? '' : key,
        entries,
        items: entries.flatMap((e) => (e.meeting ? [e.meeting] : [])),
      };
    });
  // Selecting another day in this week only updates the inspector and highlight.
  // It must not project and lay out all three mounted weeks again.
  const weekAnchor = computed(() => scheduleWeekDays(displayDay.value)[0]);
  const days = computed(() => makeDays(weekAnchor.value));
  const sections = computed(() =>
    Math.min(
      30,
      Math.max(
        11,
        ...(term.value?.meetings ?? []).map((m) => m.startSection + m.sectionCount - 1),
        ...(term.value?.reschedules ?? []).map(
          (r) => r.meeting.startSection + r.meeting.sectionCount - 1,
        ),
        ...(term.value?.sectionTimes ?? []).map((t) => t.section),
      ),
    ),
  );
  const timeline = computed(() =>
    scheduleTimeline(viewportHeight.value, sections.value, term.value?.sectionTimes ?? []),
  );
  const restBands = computed(() => {
    const value = timeline.value;
    return [
      { start: 0, end: value.times[0]?.startMinute ?? 0 },
      ...(value.lunch ? [value.lunch] : []),
      { start: value.times.at(-1)?.endMinute ?? 1440, end: 1440 },
    ].filter((band) => band.end > band.start);
  });
  const makeTimelineDays = (date: string, weekOffset = 0) =>
    makeDays(date).map((day, dayIndex) => {
      const events: TimelineEvent[] = [];
      if (undatedWeek.value) {
        for (const meeting of floatingMeetings.value.filter(
          (m) =>
            isScheduled(m) &&
            m.weekday === dayIndex + 1 &&
            m.weeks.includes(week.value + weekOffset),
        )) {
          const first = timeline.value.times.find((t) => t.section === meeting.startSection);
          const last = timeline.value.times.find(
            (t) => t.section === meeting.startSection + meeting.sectionCount - 1,
          );
          if (!first || !last) continue;
          events.push({
            id: 'virtual-' + meeting.id,
            title: meeting.title,
            location: meeting.classroom,
            color:
              meeting.colorHex ??
              store.state.courses.find((c) => c.id === meeting.courseID)?.colorHex ??
              store.state.accentColor,
            date: shanghaiDay(ui.day),
            range: { start: first.startMinute, end: last.endMinute },
            fixed: true,
            virtualMeetingID: meeting.id,
          });
        }
      }
      for (const item of day.items) {
        const range = meetingTimeRange(item.meeting, term.value!.sectionTimes);
        if (range)
          events.push({
            id: item.id,
            title: item.meeting.title,
            location: item.meeting.classroom,
            color:
              item.meeting.colorHex ??
              store.state.courses.find((c) => c.id === item.meeting.courseID)?.colorHex ??
              store.state.accentColor,
            date: item.date,
            range,
            fixed: true,
            course: item,
          });
      }
      const plans = day.entries.flatMap((e) => (e.plan ? [e.plan] : []));
      const untimed = plans.filter((p) => p.isAllDay || p.isDeadline);
      for (const occurrence of plans) {
        if (occurrence.isAllDay || occurrence.isDeadline) continue;
        const range = {
          start: Math.round(
            (dateMs(occurrence.date) - dateMs(shanghaiDay(occurrence.date))) / 60000,
          ),
          end: Math.round(
            (dateMs(
              occurrence.endDate ?? (dateMs(occurrence.date) - SWIFT_EPOCH_MS) / 1000 + 1800,
            ) -
              dateMs(shanghaiDay(occurrence.date))) /
              60000,
          ),
        };
        if (validMinuteRange(range))
          events.push({
            id: occurrence.id,
            title: occurrence.task.title,
            location: occurrence.task.location,
            color:
              occurrence.task.colorHex ??
              store.state.courses.find((c) => c.id === occurrence.task.courseID)?.colorHex ??
              store.state.accentColor,
            date: occurrence.date,
            range,
            clipped:
              dateMs(occurrence.date) !== dateMs(occurrence.task.startsAt) ||
              (occurrence.endDate != null &&
                occurrence.task.endsAt != null &&
                dateMs(occurrence.endDate) !== dateMs(occurrence.task.endsAt)),
            fixed: occurrence.isFixed,
            completed: occurrence.task.completedAt != null,
            plan: occurrence,
          });
      }
      return {
        ...day,
        untimed,
        withoutTime: day.items.filter(
          (item) => !meetingTimeRange(item.meeting, term.value!.sectionTimes),
        ),
        events: timelineLanes(
          events.map((event) => ({ ...event, ...timeline.value.rect(event.range, 18) })),
        ),
      };
    });
  const timelineDays = computed(() =>
    scheduleMode.value === 'week' ? makeTimelineDays(weekAnchor.value) : [],
  );
  const weekPages = computed(() =>
    [-1, 0, 1].map((offset) => ({
      offset,
      days:
        offset === 0
          ? timelineDays.value
          : makeTimelineDays(shiftScheduleDay(weekAnchor.value, 'week', offset), offset),
    })),
  );

  const chosen = computed(() =>
    timelineDays.value.flatMap((d) => d.events).find((e) => e.id === selectedEventID.value),
  );
  return {
    viewportHeight,
    grid,
    timelineBody,
    scroll,
    eventMotion,
    days,
    sections,
    timeline,
    restBands,
    timelineDays,
    weekPages,
    chosen,
  };
}

export type WeekTimeline = ReturnType<typeof useWeekTimeline>;
