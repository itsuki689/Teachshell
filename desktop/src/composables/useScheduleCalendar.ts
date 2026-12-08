import { computed, ref, toRaw, watch } from 'vue';
import { storeToRefs } from 'pinia';
import {
  shanghaiDayKey,
  timetableDate,
  timetableWeek,
  type TimetableTerm,
} from '../../shared/timetable';
import {
  createScheduleEventReader,
  scheduleFreeMeetings,
  scheduleCourses,
  scheduleLoosePlans,
  scheduleWeekDays,
  scheduleMonthDays,
  shiftScheduleDay,
} from '../../shared/schedule';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';

export function useScheduleCalendar() {
  const store = useLibrary();
  const ui = useWorkspaceUI();
  const { timetableTermID: selected, scheduleMode, scheduleFilters: filters } = storeToRefs(ui);
  const selectedEventID = ref(''),
    selectedDay = ref<string>();
  const previewWeekDay = ref<string>();
  const displayDay = computed(() =>
    scheduleMode.value === 'week' ? (previewWeekDay.value ?? ui.day) : ui.day,
  );
  // ui.day is the navigation anchor; only a deliberate date/card action highlights a day.
  function clearSelection() {
    selectedDay.value = undefined;
    selectedEventID.value = '';
  }
  function selectDay(day: string) {
    ui.day = day;
    selectedDay.value = day;
    selectedEventID.value = '';
  }
  const terms = computed(() => store.state.timetableTerms as unknown as TimetableTerm[]),
    term = computed(() => terms.value.find((t) => t.id === selected.value));
  const academicWeek = computed(() =>
    term.value ? timetableWeek(term.value, displayDay.value + 'T00:00:00+08:00') : undefined,
  );
  const undatedWeek = computed(
    () => scheduleMode.value === 'week' && !!term.value && term.value.weekOneMonday == null,
  );
  const courses = computed(() => scheduleCourses(store.state, selected.value));
  const selection = computed(() => ({ ...filters.value, termID: selected.value }));
  const rawState = computed(() => toRaw(store.state));
  const eventReader = computed(() => createScheduleEventReader(rawState.value, selection.value));
  const eventsOn = (day: string, month = false) => eventReader.value(day, month);
  const selectedEvents = computed(() => eventsOn(ui.day, scheduleMode.value === 'month'));
  const hasDaySelection = computed(
    () =>
      scheduleMode.value !== 'week' ||
      (!!selectedDay.value && !undatedWeek.value && !previewWeekDay.value),
  );
  const monthEvents = computed(() =>
    Object.fromEntries(scheduleMonthDays(ui.day).map((day) => [day, eventsOn(day, true)])),
  );
  const loosePlans = computed(() => scheduleLoosePlans(rawState.value, selection.value));
  const week = computed({
    get: () => {
      const t = term.value;
      if (!t) return 1;
      const candidate = academicWeek.value ?? ui.weekFor(t.id) ?? 1;
      return Math.min(t.weekCount, Math.max(1, candidate));
    },
    set: (value: number) => {
      const t = term.value;
      if (!t || !Number.isInteger(value)) return;
      const next = Math.min(t.weekCount, Math.max(1, value));
      clearSelection();
      ui.rememberWeek(t.id, next);
      // Swift keeps the selected civil weekday when moving between academic weeks.
      const weekday = ((new Date(ui.day + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1;
      const date = timetableDate(t, next, weekday);
      if (date !== undefined) ui.day = shanghaiDayKey(date);
    },
  });
  watch(
    [() => ui.identity, () => terms.value.map((t) => t.id).join(','), scheduleMode],
    () => {
      if (selected.value && !terms.value.some((t) => t.id === selected.value)) selected.value = '';
      if (scheduleMode.value === 'week' && !selected.value && terms.value.length) {
        const sorted = [...terms.value].sort((a, b) =>
          b.name.localeCompare(a.name, 'zh-CN', { numeric: true }),
        );
        selected.value = (
          sorted.find((t) => timetableWeek(t, ui.day + 'T00:00:00+08:00') !== undefined) ??
          sorted[0]
        ).id;
      }
    },
    { immediate: true },
  );
  watch(courses, () => {
    if (filters.value.courseID && !courses.value.some((c) => c.id === filters.value.courseID))
      filters.value.courseID = '';
  });
  const freeMeetings = computed(() =>
    scheduleFreeMeetings(displayDay.value, rawState.value, selection.value, week.value),
  );
  const selectedLabel = computed(() =>
    new Date(ui.day + 'T00:00:00+08:00').toLocaleDateString('zh-CN', {
      timeZone: 'Asia/Shanghai',
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    }),
  );
  const dateTitle = computed(() =>
    scheduleMode.value === 'month'
      ? `${ui.day.slice(0, 4)} 年 ${Number(ui.day.slice(5, 7))} 月`
      : scheduleMode.value === 'agenda'
        ? selectedLabel.value
        : scheduleWeekDays(displayDay.value)
            .filter((_, index) => index === 0 || index === 6)
            .map((day) => `${Number(day.slice(5, 7))}月${Number(day.slice(8))}日`)
            .join('–'),
  );
  function applyDateShift(offset: number) {
    clearSelection();
    if (undatedWeek.value) week.value += offset;
    else ui.day = shiftScheduleDay(ui.day, scheduleMode.value, offset);
  }
  return {
    selected,
    scheduleMode,
    filters,
    terms,
    term,
    academicWeek,
    undatedWeek,
    courses,
    eventsOn,
    selectedDay,
    selectedEventID,
    previewWeekDay,
    displayDay,
    hasDaySelection,
    selectedEvents,
    monthEvents,
    freeMeetings,
    loosePlans,
    week,
    selectedLabel,
    dateTitle,
    applyDateShift,
    selectDay,
    clearSelection,
  };
}

export type ScheduleCalendar = ReturnType<typeof useScheduleCalendar>;
