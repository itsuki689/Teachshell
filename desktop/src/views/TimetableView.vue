<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, toRaw, watch } from 'vue';
import {
  List,
  Plus,
  Minus,
  X,
  ArrowUp,
  ArrowDown,
  Clock,
  Camera,
  ChevronDown,
  Undo2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  Globe,
  Settings2,
} from 'lucide-vue-next';
import { dateMs, swiftNow, SWIFT_EPOCH_MS } from '../../shared/model';
import {
  timetableDate,
  timetableWeek,
  shanghaiDayKey,
  meetingTimeRange,
  isScheduled,
  shanghaiDay,
  inferWeekOneMonday,
  undergraduateSectionTimes,
} from '../../shared/timetable';
import type { TimetableTerm, TimetableOccurrence } from '../../shared/timetable';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';
import { storeToRefs } from 'pinia';
import TaskEditor from '../components/TaskEditor.vue';
import ScheduleTimeCursor from '../components/ScheduleTimeCursor.vue';
import ScheduleCursorEditor from '../components/ScheduleCursorEditor.vue';
import { useWeekMotion } from '../composables/useWeekMotion';
import { useScheduleMotion } from '../composables/useScheduleMotion';
import { scheduleTitleLines } from '../../shared/schedule-presentation';
import PlansView from './PlansView.vue';
import { ScheduleGesture, weekDragTranslation } from '../../shared/schedule-navigation';
import { ScrollContactTracker, type NativeScrollSample } from '../../shared/scroll-contact';
import { useScheduleCursor } from '../composables/useScheduleCursor';
import ScheduleQuickAdd from '../components/ScheduleQuickAdd.vue';
import { quickPlanRange } from '../../shared/schedule-quick-add';
import PlanMonthCalendar from '../components/PlanMonthCalendar.vue';
import ScheduleEventRows from '../components/ScheduleEventRows.vue';
import ScheduleMeetingDetails from '../components/ScheduleMeetingDetails.vue';
import {
  createScheduleEventReader,
  scheduleFreeMeetings,
  scheduleCourses,
  scheduleLoosePlans,
  scheduleWeekDays,
  scheduleMonthDays,
  shiftScheduleDay,
} from '../../shared/schedule';
import type { ScheduleEvent } from '../../shared/schedule';
const creatingPlan = ref<{
    preset: 'timed' | 'unscheduled' | 'linked' | 'empty' | 'allDay';
    day: string;
    courseID?: string;
    start?: string;
    end?: string;
  }>(),
  createMenu = ref(false),
  createMenuPosition = ref({ top: '0px', left: '0px' }),
  editingOccurrence = ref<PlanOccurrence>();
import Modal from '../components/Modal.vue';
import { addPlanDays, readPlan } from '../../shared/plans';
import type { PlanOccurrence } from '../../shared/plans';
import {
  scheduleTimeline,
  timelineDrop,
  timelineLanes,
  validMinuteRange,
  shiftedRange,
  resizedRange,
} from '../../shared/schedule-drag';
import type { MinuteRange } from '../../shared/schedule-drag';
const api = window.teachshelf,
  store = useLibrary(),
  emit = defineEmits<{ website: [] }>();
const moving = ref<TimetableOccurrence | null>(null),
  moveForm = reactive({
    date: '',
    startSection: 1,
    sectionCount: 1,
    classroom: '',
    customTime: false,
    start: '',
    end: '',
  });
const ui = useWorkspaceUI();
const { settings: cursor, reading: cursorTime, today } = useScheduleCursor();
const cursorEditing = ref(false),
  planListOpen = ref(false),
  datePickerOpen = ref(false);
const dateDraft = ref(ui.day);
const dayShowsCursor = computed(
  () => cursor.value.style !== 'hidden' && cursorTime.value.day === ui.day,
);
const { timetableTermID: selected, scheduleMode, scheduleFilters: filters } = storeToRefs(ui);
const editing = ref(false),
  monday = ref(''),
  weekCount = ref(20),
  endDate = ref(''),
  referenceDate = ref(''),
  referenceWeek = ref(1),
  settingsContext = ref<{ id: string; root: string; revision: string }>(),
  times = ref<{ section: number; start: string; end: string }[]>([]);
const fixedEditing = ref(false),
  showPlans = computed({
    get: () => filters.value.showsActivities,
    set: (value: boolean) => {
      filters.value.showsActivities = value;
    },
  }),
  grid = ref<HTMLElement>(),
  timelineBody = ref<HTMLElement>(),
  agendaScroll = ref<HTMLElement>(),
  scroll = ref<HTMLElement>();
watch([() => ui.day, scheduleMode], async () => {
  await nextTick();
  agendaScroll.value?.scrollTo({ top: 0 });
});
const selectedEventID = ref(''),
  selectedDay = ref<string>(),
  viewportHeight = ref(600);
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
watch(
  () => ui.day,
  () => {
    clearDrag();
    clearSelection();
  },
  { flush: 'sync' },
);
function clearCanvasSelection(event: PointerEvent) {
  if (
    event.button === 0 &&
    !(event.target as HTMLElement).closest('.timeline-event,.timeline-resize,.weekday-heading')
  )
    clearSelection();
}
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
const moveGuard = ref<{ revision: string; root: string }>();
interface TimelineEvent {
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
interface DragState {
  event: TimelineEvent;
  termID: string | undefined;
  pointerID: number;
  originX: number;
  originY: number;
  grabOffset: number;
  edge: 'move' | 'start' | 'end';
  active: boolean;
  guard: { revision: string; root: string };
  target?: ReturnType<typeof timelineDrop>;
  source: { left: number; top: number; width: number; height: number };
  translation: { x: number; y: number };
}
const drag = ref<DragState>();
const eventMotion = useScheduleMotion(scroll);
let capture: HTMLElement | undefined,
  suppressClickUntil = 0;
const terms = computed(() => store.state.timetableTerms as unknown as TimetableTerm[]),
  term = computed(() => terms.value.find((t) => t.id === selected.value));
const academicWeek = computed(() =>
  term.value ? timetableWeek(term.value, ui.day + 'T00:00:00+08:00') : undefined,
);
const undatedWeek = computed(
  () => scheduleMode.value === 'week' && !!term.value && term.value.weekOneMonday == null,
);
const courses = computed(() => scheduleCourses(store.state, selected.value));
const selection = computed(() => ({ ...filters.value, termID: selected.value }));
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
const rawState = computed(() => toRaw(store.state));
const eventReader = computed(() => createScheduleEventReader(rawState.value, selection.value));
const eventsOn = (day: string, month = false) => eventReader.value(day, month);
const selectedEvents = computed(() => eventsOn(ui.day, scheduleMode.value === 'month'));
const hasDaySelection = computed(
  () => scheduleMode.value !== 'week' || (!!selectedDay.value && !undatedWeek.value),
);
const monthEvents = computed(() =>
  Object.fromEntries(scheduleMonthDays(ui.day).map((day) => [day, eventsOn(day, true)])),
);
const loosePlans = computed(() => scheduleLoosePlans(rawState.value, selection.value));
const editingTask = ref<import('../../shared/model').StudyTask>();
const meetingDetails = ref<{
  termID: string;
  meetingID: string;
  occurrence?: TimetableOccurrence;
}>();
const freeMeetings = computed(() =>
  scheduleFreeMeetings(ui.day, rawState.value, selection.value, week.value),
);
function openMeeting(meetingID: string, occurrence?: TimetableOccurrence, termID = selected.value) {
  meetingDetails.value = { termID, meetingID, occurrence };
}
function meetingChanged(day?: string) {
  meetingDetails.value = undefined;
  if (day) ui.day = day;
}
function createPlan(
  preset: 'timed' | 'unscheduled' | 'linked' | 'empty' | 'allDay',
  day = ui.day,
  courseID = filters.value.courseID,
) {
  createMenu.value = false;
  meetingDetails.value = undefined;
  creatingPlan.value = { preset, day, courseID };
}
async function undoTimetable() {
  const expected = guard();
  if (expected) {
    const settle = eventMotion.capture();
    if (await store.change(() => api.undoTimetableChange(expected), '已撤销上次课表修改'))
      await settle();
  }
}
async function undoPlan() {
  const expected = guard();
  if (expected) await store.change(() => api.undoPlanChange(expected), '已撤销上次计划修改');
}

const daySections = [
  { id: 'allDay', title: '全天计划' },
  { id: 'deadlines', title: '当天截止' },
  { id: 'timed', title: '时间安排' },
] as const;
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
      : scheduleWeekDays(ui.day)
          .filter((_, index) => index === 0 || index === 6)
          .map((day) => `${Number(day.slice(5, 7))}月${Number(day.slice(8))}日`)
          .join('–'),
);
function applyDateShift(offset: number) {
  clearSelection();
  if (undatedWeek.value) week.value += offset;
  else ui.day = shiftScheduleDay(ui.day, scheduleMode.value, offset);
}
const capturingWeek = ref(false);
async function copyWeek() {
  const board = weekStrip.value?.querySelector<HTMLElement>('.timeline-board');
  if (!board || capturingWeek.value || scheduleMode.value !== 'week') return;
  capturingWeek.value = true;
  weekMotion.reset();
  try {
    await nextTick();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const rect = board.getBoundingClientRect();
    const result = await api.copyWeekImage({
      x: Math.ceil(rect.x),
      y: Math.ceil(rect.y),
      width: Math.floor(rect.width),
      height: Math.floor(rect.height),
    });
    store.status = `周课表已复制为 PNG（${result.width} × ${result.height}）`;
  } catch (error) {
    store.error = String(error);
  } finally {
    capturingWeek.value = false;
  }
}
const weekStrip = ref<HTMLElement>();
const weekMotion = useWeekMotion(
  weekStrip,
  () => store.state.animateWeekNavigation !== false && scheduleMode.value === 'week',
);
function shiftDate(offset: number) {
  clearDrag();
  if (scheduleMode.value === 'week') void weekMotion.navigate(offset, () => applyDateShift(offset));
  else applyDateShift(offset);
}
let gesture: ScheduleGesture | undefined, gestureTimer: ReturnType<typeof setTimeout> | undefined;
let gestureSurface: HTMLElement | undefined,
  gestureConsumed = false,
  gestureBottom = false,
  gestureBase = 0,
  gestureMotionStarted = false,
  gestureLastTime = -Infinity,
  gestureLastTrusted = false;
let nativeScrollActive = false,
  nativePhasesSeen = false;
let nativeReleaseFrame: number | undefined,
  nativeReleaseTime = 0;
type ScheduleWheelInput = Pick<
  WheelEvent,
  | 'target'
  | 'deltaX'
  | 'deltaY'
  | 'deltaMode'
  | 'ctrlKey'
  | 'altKey'
  | 'metaKey'
  | 'shiftKey'
  | 'buttons'
  | 'isTrusted'
  | 'preventDefault'
>;
let pendingNativeWheel:
  { event: ScheduleWheelInput; time: number; mode: typeof scheduleMode.value } | undefined;
let releaseScrollPhase: (() => void) | undefined, releaseScrollContact: (() => void) | undefined;
const contactTracker = new ScrollContactTracker();
let usesContactEvents = false,
  contactClockOffset = 0,
  contactHorizontal = false;
function scrollContact(sample: NativeScrollSample) {
  if (!sample.eligible) {
    contactHorizontal = false;
    gestureConsumed = false;
  }
  const contact = contactTracker.read(sample);
  if (!contact) return;
  usesContactEvents = true;
  if (
    contact.stage === 'cancel' ||
    !document.hasFocus() ||
    document.querySelector('.modal-backdrop:not([inert])')
  ) {
    contactTracker.reset();
    cancelGesture();
    return;
  }
  if (contact.stage === 'begin') {
    // Replace a possible leading DOM wheel, but preserve a running settle so
    // the new contact can grab the page at its actual presented position.
    if (gesture) cancelGesture();
    clearTimeout(gestureTimer);
    pendingNativeWheel = undefined;
    nativePhasesSeen = true;
    nativeScrollActive = true;
    gestureConsumed = false;
    contactHorizontal = false;
    contactClockOffset = performance.now() - contact.timestamp;
  }
  const time = contact.timestamp + contactClockOffset;
  const target = document.elementFromPoint(contact.x, contact.y);
  if (target instanceof HTMLElement) {
    trackScheduleWheel(
      {
        target,
        deltaX: contact.deltaX,
        deltaY: contact.deltaY,
        deltaMode: 0,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        shiftKey: false,
        buttons: 0,
        isTrusted: true,
        preventDefault() {},
      },
      time,
    );
    contactHorizontal ||= gesture?.axis === 'x' && scheduleMode.value === 'week';
  }
  if (contact.stage === 'end') {
    nativeScrollActive = false;
    // AppKit includes the final contact sample. Release immediately; neither
    // Chromium's coalesced wheel nor its later momentum-end is part of contact.
    gesture?.release(time);
    finishGesture();
  }
}
function finishNativeScroll() {
  if (nativeReleaseFrame !== undefined) cancelAnimationFrame(nativeReleaseFrame);
  nativeReleaseFrame = undefined;
  nativeScrollActive = false;
  // Waiting for the input frame must not artificially slow the flick velocity.
  gesture?.release(Math.max(nativeReleaseTime, gestureLastTime));
  finishGesture();
}
function scrollPhase(phase: 'begin' | 'end') {
  if (usesContactEvents) return;
  if (!document.hasFocus() || document.querySelector('.modal-backdrop:not([inert])')) {
    cancelGesture();
    return;
  }
  if (phase === 'end' && !nativeScrollActive) return;
  clearTimeout(gestureTimer);
  if (phase === 'begin') {
    if (nativeReleaseFrame !== undefined) finishNativeScroll();
    const lead = pendingNativeWheel;
    pendingNativeWheel = undefined;
    // Chromium can deliver the first DOM wheel before its native begin IPC.
    // Adopt that first fallback contact, rather than releasing it twice.
    const adoptsFallback =
      !nativeScrollActive && gestureLastTrusted && performance.now() - gestureLastTime <= 64;
    if (gesture && !adoptsFallback) cancelGesture();
    nativePhasesSeen = true;
    nativeScrollActive = true;
    if (
      lead &&
      performance.now() - lead.time <= 64 &&
      lead.mode === scheduleMode.value &&
      lead.event.target instanceof HTMLElement &&
      lead.event.target.isConnected
    )
      trackScheduleWheel(lead.event, lead.time);
  } else if (nativeScrollActive) {
    // Native IPC can precede Chromium's last coalesced DOM wheel. That wheel
    // completes the release below; two frames bound the wait if it arrived first.
    // A fling/end pair still owns just one release and cannot page twice.
    if (nativeReleaseFrame === undefined) {
      nativeReleaseTime = performance.now();
      nativeReleaseFrame = requestAnimationFrame(() => {
        nativeReleaseFrame = requestAnimationFrame(finishNativeScroll);
      });
    }
  }
}
function cancelGesture() {
  if (nativeReleaseFrame !== undefined) cancelAnimationFrame(nativeReleaseFrame);
  nativeReleaseFrame = undefined;
  nativeScrollActive = false;
  pendingNativeWheel = undefined;
  clearTimeout(gestureTimer);
  gesture = undefined;
  gestureSurface = undefined;
  gestureConsumed = false;
  gestureBase = 0;
  gestureMotionStarted = false;
  gestureLastTime = -Infinity;
  gestureLastTrusted = false;
  weekMotion.reset();
}
function finishGesture() {
  clearTimeout(gestureTimer);
  const current = gesture;
  gesture = undefined;
  gestureSurface = undefined;
  if (!current || current.axis !== 'x' || gestureConsumed || scheduleMode.value !== 'week') return;
  const offset = current.destination(weekStrip.value?.clientWidth ?? 800, gestureBase);
  const outsideTerm =
    undatedWeek.value &&
    ((offset < 0 && week.value <= 1) || (offset > 0 && week.value >= (term.value?.weekCount ?? 1)));
  if (offset && !outsideTerm)
    void weekMotion.navigate(offset, () => applyDateShift(offset), current.velocity(), true);
  else weekMotion.settle(weekMotion.stop(), current.velocity());
}
function scheduleWheel(event: WheelEvent, time = performance.now()) {
  if (usesContactEvents) {
    if (
      (contactHorizontal || gestureConsumed) &&
      event.target instanceof HTMLElement &&
      event.target.closest('.timetable-scroll,.schedule-day-view,.month-board')
    )
      event.preventDefault();
    return;
  }
  trackScheduleWheel(event, time);
}
function trackScheduleWheel(event: ScheduleWheelInput, time: number) {
  const target = event.target as HTMLElement;
  if (
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey ||
    event.buttons !== 0 ||
    store.busy ||
    event.deltaMode !== 0 ||
    (!nativeScrollActive && Math.max(Math.abs(event.deltaX), Math.abs(event.deltaY)) >= 100) ||
    document.querySelector('.modal-backdrop:not([inert])') ||
    target.closest('input,select,textarea,[contenteditable=true],.choice-popup') ||
    drag.value ||
    creation.value ||
    !document.hasFocus()
  )
    return;
  const surface = target.closest<HTMLElement>('.timetable-scroll,.schedule-day-view,.month-board');
  if (!surface) return;
  // Inactive wheel deltas never move or commit a page. Keep only a trusted lead
  // sample, and accept it once only if a native begin immediately follows it.
  if (nativePhasesSeen && !nativeScrollActive) {
    if (event.isTrusted) pendingNativeWheel = { event, time, mode: scheduleMode.value };
    return;
  }
  if (!gesture || (surface !== gestureSurface && !gestureConsumed)) {
    gesture = new ScheduleGesture();
    gestureSurface = surface;
    gestureConsumed = false;
    gestureBase = 0;
    gestureMotionStarted = false;
    gestureBottom = surface.scrollTop + surface.clientHeight >= surface.scrollHeight - 2;
  }
  gestureLastTime = time;
  gestureLastTrusted = event.isTrusted;
  const axis = gesture.feed(event.deltaX, event.deltaY, time);
  clearTimeout(gestureTimer);
  if (!nativeScrollActive) gestureTimer = setTimeout(finishGesture, 100);
  if (axis === 'x' && scheduleMode.value === 'week' && weekStrip.value) {
    // Let Chromium observe the lead wheel so it can produce native begin/end.
    // Preventing that first wheel would keep the entire contact in fallback mode.
    if (nativeScrollActive) event.preventDefault();
    if (!gestureConsumed) {
      if (!gestureMotionStarted) {
        gestureBase = weekMotion.begin();
        gestureMotionStarted = true;
      }
      weekMotion.drag(
        weekDragTranslation(
          gestureBase + gesture.x,
          weekStrip.value.clientWidth,
          !undatedWeek.value || week.value > 1,
          !undatedWeek.value || week.value < (term.value?.weekCount ?? 1),
        ),
      );
    }
  } else if (
    nativeScrollActive &&
    axis === 'y' &&
    gesture.count >= 2 &&
    Math.abs(gesture.y) >= 70 &&
    !gestureConsumed
  ) {
    const direction = gesture.y < 0 ? -1 : 1;
    const modes = ['month', 'week', 'agenda'] as const,
      index = modes.indexOf(scheduleMode.value),
      next = index + direction;
    if (
      next < 0 ||
      next > 2 ||
      (scheduleMode.value === 'agenda' && direction < 0 && !gestureBottom)
    )
      return;
    // Nested vertical content gets its normal scrolling unless it starts at the
    // appropriate edge. One mode change per gesture, even with momentum deltas.
    if (direction > 0 && surface.scrollTop > 1) return;
    event.preventDefault();
    gestureConsumed = true;
    void ui.openSchedule(modes[next]);
  }
  if (nativeReleaseFrame !== undefined) finishNativeScroll();
}
watch(scheduleMode, () => {
  pendingNativeWheel = undefined;
  // A button switch cannot turn an unfinished month/day contact into a week
  // swipe. A gesture-triggered vertical switch keeps its one-level consumed lock.
  if (!gestureConsumed) cancelGesture();
  weekMotion.reset();
  eventMotion.reset();
});
watch(
  [
    () => store.snapshot?.root,
    () => JSON.stringify(filters.value),
    () => store.state.animateWeekNavigation,
  ],
  cancelGesture,
);
function openEvent(event: ScheduleEvent) {
  if (event.plan) editingOccurrence.value = event.plan;
  else if (event.meeting && event.term)
    openMeeting(event.meeting.meeting.id, event.meeting, event.term.id);
}
const pendingDaySection = ref<'allDay' | 'deadlines'>();
function revealDaySection() {
  const section = pendingDaySection.value;
  if (!section || !agendaScroll.value) return;
  agendaScroll.value
    .querySelector<HTMLElement>(`[data-section="${section}"]`)
    ?.scrollIntoView({ block: 'start', behavior: 'instant' });
  pendingDaySection.value = undefined;
}
async function openBand(day: string, section: 'allDay' | 'deadlines') {
  pendingDaySection.value = section;
  await openDay(day);
  await nextTick();
  revealDaySection();
}
async function openDay(day: string) {
  ui.day = day;
  await ui.openSchedule('agenda');
}
const statusOperation = ref<{ event: PlanOccurrence; action: 'complete' | 'reopen' | 'cancel' }>();
const statusScope = ref<'all' | 'thisOccurrence' | 'thisAndFuture'>('all');
const statusTitle = computed(() =>
  statusOperation.value?.action === 'complete'
    ? '完成计划'
    : statusOperation.value?.action === 'reopen'
      ? '恢复待完成'
      : '取消计划',
);
async function eventStatus(entry: ScheduleEvent, action: 'complete' | 'reopen' | 'cancel') {
  if (!entry.plan) return;
  if (!entry.plan.task.repeatRule && action !== 'cancel') {
    await store.change(
      () => api.setPlanStatus(entry.plan!.task.id, action, 'all'),
      '计划状态已更新',
    );
    return;
  }
  statusOperation.value = { event: entry.plan, action };
  statusScope.value = entry.plan.task.repeatRule ? 'thisOccurrence' : 'all';
}
async function applyStatus() {
  const op = statusOperation.value;
  if (!op) return;
  const value = await store.change(
    () => api.setPlanStatus(op.event.task.id, op.action, statusScope.value, op.event.originalDate),
    '计划状态已更新',
  );
  if (value) statusOperation.value = undefined;
}
const week = computed({
  get: () => {
    const t = term.value;
    if (!t) return 1;
    const candidate = timetableWeek(t, ui.day + 'T00:00:00+08:00') ?? ui.weekFor(t.id) ?? 1;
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
        sorted.find((t) => timetableWeek(t, ui.day + 'T00:00:00+08:00') !== undefined) ?? sorted[0]
      ).id;
    }
  },
  { immediate: true },
);
watch(courses, () => {
  if (filters.value.courseID && !courses.value.some((c) => c.id === filters.value.courseID))
    filters.value.courseID = '';
});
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
const weekAnchor = computed(() => scheduleWeekDays(ui.day)[0]);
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
          isScheduled(m) && m.weekday === dayIndex + 1 && m.weeks.includes(week.value + weekOffset),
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
        start: Math.round((dateMs(occurrence.date) - dateMs(shanghaiDay(occurrence.date))) / 60000),
        end: Math.round(
          (dateMs(occurrence.endDate ?? (dateMs(occurrence.date) - SWIFT_EPOCH_MS) / 1000 + 1800) -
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
const targetConflicts = computed(() => {
  const target = drag.value?.target;
  if (!target) return [];
  return timelineDays.value[target.dayIndex].events.filter(
    (e) =>
      e.id !== drag.value!.event.id &&
      e.range.start < target.range.end &&
      e.range.end > target.range.start,
  );
});
function guard() {
  return store.snapshot
    ? { revision: store.snapshot.revision, root: store.snapshot.root }
    : undefined;
}
function guardCurrent(value: { revision: string; root: string } | undefined) {
  return (
    !!value && value.root === store.snapshot?.root && value.revision === store.snapshot?.revision
  );
}
function laneStyle(item: { lane: number; laneCount: number }) {
  return {
    left: `${(item.lane * 100) / item.laneCount}%`,
    width: `${100 / item.laneCount}%`,
  };
}
function eventStyle(
  event: TimelineEvent & { top: number; height: number; lane: number; laneCount: number },
) {
  const box = eventRect(event);
  return {
    '--event-color': event.color,
    '--event-title-lines': scheduleTitleLines(box.height),
    top: box.top + 'px',
    height: box.height + 'px',
    ...laneStyle(event),
  };
}
function eventRect(event: TimelineEvent & { top: number; height: number }) {
  const state = drag.value;
  return state?.active && state.edge !== 'move' && state.event.id === event.id && state.target
    ? timeline.value.rect(state.target.range, 18)
    : event;
}
async function chooseEvent(event: TimelineEvent) {
  if (Date.now() < suppressClickUntil) return;
  if (event.virtualMeetingID) {
    openMeeting(event.virtualMeetingID);
    return;
  }
  if (event.fixed && !fixedEditing.value) return;
  ui.day = shanghaiDayKey(event.date);
  await nextTick();
  selectedDay.value = shanghaiDayKey(event.date);
  selectedEventID.value = event.id;
}
function startDrag(
  event: PointerEvent,
  item: TimelineEvent,
  edge: 'move' | 'start' | 'end' = 'move',
) {
  // Suppress only the old drag's release click; a fresh press is a new selection.
  if (event.button === 0) suppressClickUntil = 0;
  if (
    event.button !== 0 ||
    item.virtualMeetingID ||
    item.clipped ||
    store.busy ||
    (item.fixed && !fixedEditing.value)
  )
    return;
  const currentGuard = guard();
  if (!currentGuard) return;
  const element = event.currentTarget as HTMLElement,
    rect = element.getBoundingClientRect();
  capture = element;
  capture.setPointerCapture(event.pointerId);
  capture.focus();
  drag.value = {
    event: item,
    termID: term.value?.id,
    pointerID: event.pointerId,
    originX: event.clientX,
    originY: event.clientY,
    grabOffset: event.clientY - rect.top,
    source: {
      left: rect.left - grid.value!.getBoundingClientRect().left,
      top: rect.top - grid.value!.getBoundingClientRect().top,
      width: rect.width,
      height: rect.height,
    },
    translation: { x: 0, y: 0 },
    edge,
    active: false,
    guard: currentGuard,
  };
  event.preventDefault();
}
function dragTarget(event: PointerEvent, state: DragState) {
  const canvas = grid.value,
    viewport = scroll.value;
  if (!canvas || !viewport) return;
  if (state.edge !== 'move') {
    const initial = timeline.value.y(state.event.range[state.edge]);
    const position = Math.max(
      0,
      Math.min(timeline.value.height - 0.001, initial + event.clientY - state.originY),
    );
    const minute = timeline.value.minute(position, 1);
    const range = minute == null ? undefined : resizedRange(state.event.range, state.edge, minute);
    const dayIndex = days.value.findIndex(
      (day) => day.day != null && shanghaiDayKey(day.day) === shanghaiDayKey(state.event.date),
    );
    return range && dayIndex >= 0
      ? { date: shanghaiDay(state.event.date), dayIndex, range }
      : undefined;
  }
  const rect = canvas.getBoundingClientRect(),
    visible = viewport.getBoundingClientRect();
  if (
    event.clientX < visible.left ||
    event.clientX >= visible.right ||
    event.clientY < visible.top ||
    event.clientY >= visible.bottom
  )
    return;
  return timelineDrop(
    {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      grabOffset: state.grabOffset,
      days: days.value.map((d) => d.day),
      range: state.event.range,
    },
    timeline.value,
  );
}
const quickPlan = ref<{
  day: string;
  range: MinuteRange;
  courseID?: string;
  colorHex: string;
  guard: { root: string; revision: string };
}>();
async function toggleQuickPlans(event: Event) {
  const expected = guard();
  if (!expected) return;
  const enabled = (event.target as HTMLInputElement).checked;
  await store.change(
    () => api.saveQuickPlanCreation(enabled, expected),
    enabled ? '快捷添加已开启' : '快捷添加已关闭',
  );
}
const creation = ref<{
  day: string;
  pointerID: number;
  x: number;
  y: number;
  minute: number;
  active: boolean;
  range?: MinuteRange;
  guard: { root: string; revision: string };
}>();
function creationPoint(event: PointerEvent, day: string) {
  const column = grid.value?.querySelector<HTMLElement>(`[data-day="${day}"]`),
    viewport = scroll.value;
  if (!column || !viewport) return;
  const box = column.getBoundingClientRect(),
    visible = viewport.getBoundingClientRect();
  if (
    event.clientX < box.left ||
    event.clientX >= box.right ||
    event.clientY < Math.max(box.top, visible.top) ||
    event.clientY >= Math.min(box.bottom, visible.bottom)
  )
    return;
  return timeline.value.minute(event.clientY - box.top, 10);
}
function startCreation(event: PointerEvent, day: string) {
  if (event.button === 0 && event.target === event.currentTarget) clearSelection();
  if (
    undatedWeek.value ||
    !day ||
    event.target !== event.currentTarget ||
    event.button !== 0 ||
    store.busy ||
    !showPlans.value ||
    drag.value
  )
    return;
  const expected = guard(),
    minute = creationPoint(event, day);
  if (!expected || minute == null || minute >= 1440) return;
  selectedEventID.value = '';
  creation.value = {
    day,
    pointerID: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    minute,
    active: false,
    guard: expected,
  };
  capture = event.currentTarget as HTMLElement;
  capture.setPointerCapture(event.pointerId);
  capture.focus();
  event.preventDefault();
}
function moveCreation(event: PointerEvent) {
  const current = creation.value;
  if (!current || event.pointerId !== current.pointerID) return;
  if (!current.active && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 8)
    return;
  current.active = true;
  const minute = creationPoint(event, current.day);
  current.range =
    minute == null
      ? undefined
      : {
          start: Math.min(current.minute, minute),
          end: Math.min(1440, Math.max(current.minute, minute) + 10),
        };
}
function movePointer(event: PointerEvent) {
  if (creation.value) {
    moveCreation(event);
    return;
  }
  const state = drag.value;
  if (!state || event.pointerId !== state.pointerID) return;
  if (
    !state.active &&
    Math.hypot(event.clientX - state.originX, event.clientY - state.originY) <
      (state.edge === 'move' ? 6 : 2)
  )
    return;
  state.active = true;
  state.translation = { x: event.clientX - state.originX, y: event.clientY - state.originY };
  selectedEventID.value = state.event.id;
  state.target = dragTarget(event, state);
  event.preventDefault();
}
function clearDrag() {
  resetDragState(true);
}
function resetDragState(animate: boolean) {
  const settle = animate && drag.value?.active ? capturePointerPosition() : undefined;
  const pending = creation.value;
  creation.value = undefined;
  if (pending && capture?.hasPointerCapture(pending.pointerID))
    capture.releasePointerCapture(pending.pointerID);
  const state = drag.value;
  drag.value = undefined;
  if (state?.active) suppressClickUntil = Date.now() + 200;
  if (state && capture?.hasPointerCapture(state.pointerID))
    capture.releasePointerCapture(state.pointerID);
  capture = undefined;
  if (settle) void settle(280);
}
function capturePointerPosition() {
  const preview = grid.value?.querySelector<HTMLElement>('.timeline-drag-preview');
  return eventMotion.capture(
    preview && drag.value
      ? new Map([[drag.value.event.id, preview.getBoundingClientRect()]])
      : undefined,
  );
}
async function endPointer(event: PointerEvent) {
  if (creation.value) {
    if (event.pointerId !== creation.value.pointerID) return;
    moveCreation(event);
    const pending = creation.value;
    clearDrag();
    if (
      pending.active &&
      pending.range &&
      guardCurrent(pending.guard) &&
      validMinuteRange(pending.range)
    ) {
      ui.day = pending.day;
      createPlan('empty', pending.day);
      creatingPlan.value!.start = pending.day + 'T' + clock(pending.range.start) + ':00+08:00';
      creatingPlan.value!.end = pending.day + 'T' + clock(pending.range.end) + ':00+08:00';
    }
    if (
      !pending.active &&
      !undatedWeek.value &&
      store.state.allowQuickPlans !== false &&
      guardCurrent(pending.guard)
    ) {
      const column = grid.value?.querySelector<HTMLElement>(`[data-day="${pending.day}"]`);
      const range =
        column && creationPoint(event, pending.day) != null
          ? quickPlanRange(pending.y - column.getBoundingClientRect().top, timeline.value)
          : undefined;
      if (range) {
        ui.day = pending.day;
        const course = store.state.courses.find((c) => c.id === filters.value.courseID);
        quickPlan.value = {
          day: pending.day,
          range,
          courseID: course?.id,
          colorHex: course?.colorHex ?? store.state.accentColor,
          guard: pending.guard,
        };
      }
    }
    return;
  }
  const state = drag.value;
  if (!state || event.pointerId !== state.pointerID) return;
  const target = state.active ? dragTarget(event, state) : undefined;
  const settle = state.active ? capturePointerPosition() : undefined;
  resetDragState(false);
  if (!target) {
    if (settle) await settle(280);
    return;
  }
  await applyEventTime(
    state.event,
    target.date,
    target.range,
    state.guard,
    state.termID,
    state.edge === 'move' ? 340 : 280,
    settle,
  );
}
async function applyEventTime(
  item: TimelineEvent,
  date: number,
  range: MinuteRange,
  expected: { revision: string; root: string },
  termID: string | undefined,
  settleDuration = 340,
  capturedSettle?: ReturnType<typeof eventMotion.capture>,
) {
  const rebound = () => capturedSettle?.(280);
  if (store.busy || item.clipped || (item.fixed && !fixedEditing.value)) return rebound();
  if (!guardCurrent(expected) || term.value?.id !== termID) {
    store.error = '资料库已变化，已取消这次时间调整。';
    return rebound();
  }
  if (
    !validMinuteRange(range) ||
    (item.course && term.value && timetableWeek(term.value, date) === undefined)
  )
    return rebound();
  if (
    shanghaiDayKey(date) === shanghaiDayKey(item.date) &&
    range.start === item.range.start &&
    range.end === item.range.end
  )
    return rebound();
  const settle = capturedSettle ?? eventMotion.capture();
  let saved;
  if (item.course)
    saved = await store.change(
      () =>
        api.rescheduleTimetableClass(
          termID!,
          item.course!.meeting.id,
          item.course!.originalDate,
          {
            date,
            startSection: item.course!.meeting.startSection,
            sectionCount: item.course!.meeting.sectionCount,
            classroom: item.course!.meeting.classroom,
            startMinute: range.start,
            endMinute: range.end,
          },
          { ...expected },
        ),
      '已调整这次课程时间',
    );
  else if (item.plan)
    saved = await store.change(
      () =>
        api.setPlanOccurrenceTime(
          item.plan!.task.id,
          item.plan!.originalDate,
          date,
          { ...range },
          { ...expected },
        ),
      '已调整这次计划时间',
    );
  if (saved && store.snapshot?.root === expected.root && term.value?.id === termID) {
    ui.day = shanghaiDayKey(date);
    await nextTick();
    selectedEventID.value = item.id;
    selectedDay.value = shanghaiDayKey(date);
    await settle(settleDuration);
  } else if (capturedSettle) await rebound();
}
function editingKeyContext(event: KeyboardEvent) {
  return (
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    scheduleMode.value !== 'week' ||
    store.busy ||
    !!document.querySelector('[role="dialog"]') ||
    !!(
      event.target instanceof HTMLElement &&
      event.target.closest('input,textarea,select,[contenteditable="true"]')
    )
  );
}
async function timeKey(event: KeyboardEvent, item: TimelineEvent, edge?: 'start' | 'end') {
  if (editingKeyContext(event) || item.clipped || drag.value || (item.fixed && !fixedEditing.value))
    return;
  let minutes = 0,
    days = 0;
  if (event.key === 'ArrowUp') minutes = edge ? -1 : -10;
  else if (event.key === 'ArrowDown') minutes = edge ? 1 : 10;
  else if (event.key === '-' || event.key === '+' || event.key === '=')
    minutes = event.key === '-' ? -1 : 1;
  else if (!edge && event.key === 'ArrowLeft') days = -1;
  else if (!edge && event.key === 'ArrowRight') days = 1;
  else return;
  event.preventDefault();
  event.stopPropagation();
  const expected = guard();
  if (!expected) return;
  const range = edge
    ? resizedRange(item.range, edge, item.range[edge] + minutes, 1)
    : shiftedRange(item.range, minutes);
  if (range) {
    const focused = event.currentTarget;
    await applyEventTime(item, addPlanDays(item.date, days), range, expected, term.value?.id);
    // Saving disables controls, and moving between days recreates the card. Keep
    // repeated time keys on that control without taking focus back from the user.
    await nextTick();
    if (
      chosen.value?.id === item.id &&
      (document.activeElement === document.body || document.activeElement === focused)
    )
      grid.value
        ?.querySelector<HTMLButtonElement>(
          edge
            ? `.timeline-resize.${edge}`
            : `.timeline-event[data-event-id="${CSS.escape(item.id)}"]`,
        )
        ?.focus({ preventScroll: true });
  }
}
function canNudge(item: TimelineEvent, minutes = 0, days = 0, edge?: 'start' | 'end') {
  if (store.busy || item.clipped || drag.value || (item.fixed && !fixedEditing.value)) return false;
  const range = edge
    ? resizedRange(item.range, edge, item.range[edge] + minutes, 1)
    : shiftedRange(item.range, minutes);
  // resizedRange clamps at the edge; disable controls that cannot move farther.
  if (!range || (edge && range[edge] !== item.range[edge] + minutes)) return false;
  return !(
    item.course &&
    term.value &&
    timetableWeek(term.value, addPlanDays(item.date, days)) === undefined
  );
}
async function nudgeChosen(minutes = 0, days = 0, edge?: 'start' | 'end') {
  const item = chosen.value,
    expected = guard();
  if (!item || !expected || !canNudge(item, minutes, days, edge)) return;
  const range = edge
    ? resizedRange(item.range, edge, item.range[edge] + minutes, 1)
    : shiftedRange(item.range, minutes);
  if (range)
    await applyEventTime(item, addPlanDays(item.date, days), range, expected, term.value?.id);
}
function resizeStyle(
  item: TimelineEvent & { top: number; height: number; lane: number; laneCount: number },
  edge: 'start' | 'end',
) {
  const box = eventRect(item);
  return {
    top: box.top + (edge === 'end' ? box.height - 6 : 0) + 'px',
    ...laneStyle(item),
  };
}
function cancelKey(event: KeyboardEvent) {
  if (
    event.key === 'Escape' &&
    scheduleMode.value === 'week' &&
    !document.querySelector('[role="dialog"]') &&
    !(
      event.target instanceof HTMLElement &&
      event.target.closest('input,textarea,select,[contenteditable="true"]')
    )
  ) {
    event.preventDefault();
    cancelGesture();
    clearDrag();
    clearSelection();
    if (
      document.activeElement instanceof HTMLElement &&
      document.activeElement.closest('.timeline-event,.timeline-resize')
    ) {
      grid.value?.querySelector<HTMLElement>('.timeline-day')?.focus({ preventScroll: true });
    }
  }
}
function lostFocus() {
  contactTracker.reset();
  cancelGesture();
  clearDrag();
}
watch(
  [
    () => store.snapshot?.root,
    () => term.value?.id,
    showPlans,
    scheduleMode,
    () => JSON.stringify(filters.value),
  ],
  () => {
    clearDrag();
    clearSelection();
  },
);
watch(week, () => {
  if (undatedWeek.value) {
    clearDrag();
    clearSelection();
  }
});
// Resize invalidates pointer geometry, but the selected occurrence still exists
// and its details should remain available when the window becomes narrower.
watch(viewportHeight, clearDrag);
watch(fixedEditing, () => {
  clearDrag();
  if (chosen.value?.fixed) selectedEventID.value = '';
});
watch(
  () => store.snapshot?.revision,
  (next, previous) => {
    if (next !== previous && (drag.value || creation.value)) {
      store.status = '资料库已变化，已取消这次拖动';
      clearDrag();
    }
  },
);
onMounted(() => {
  releaseScrollPhase = api.onScrollPhase(scrollPhase);
  releaseScrollContact = api.onScrollContact(scrollContact);
  window.addEventListener('pointermove', movePointer);
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', clearDrag);
  window.addEventListener('keydown', cancelKey);
  window.addEventListener('blur', lostFocus);
});
onUnmounted(() => {
  releaseScrollPhase?.();
  releaseScrollContact?.();
  contactTracker.reset();
  cancelGesture();
  clearDrag();
  viewportObserver?.disconnect();
  window.removeEventListener('pointermove', movePointer);
  window.removeEventListener('pointerup', endPointer);
  window.removeEventListener('pointercancel', clearDrag);
  window.removeEventListener('keydown', cancelKey);
  window.removeEventListener('blur', lostFocus);
});
function clock(minutes: number) {
  return (
    String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0')
  );
}
function openSettings() {
  const t = term.value;
  if (!t) return;
  const expected = guard();
  if (!expected) return;
  settingsContext.value = { id: t.id, ...expected };
  referenceDate.value = shanghaiDayKey(swiftNow());
  referenceWeek.value = timetableWeek(t, swiftNow()) ?? 1;
  monday.value = t.weekOneMonday == null ? '' : shanghaiDayKey(t.weekOneMonday);
  weekCount.value = t.weekCount;
  endDate.value = t.endDate == null ? '' : shanghaiDayKey(t.endDate);
  // Keep saved and moved sections even when no ordinary meeting uses them.
  const count = sections.value;
  times.value = Array.from({ length: count }, (_, i) => {
    const existing = t.sectionTimes.find((s) => s.section === i + 1);
    return {
      section: i + 1,
      start: existing ? clock(existing.startMinute) : '',
      end: existing ? clock(existing.endMinute) : '',
    };
  });
  editing.value = true;
}
const inferredMonday = computed(() => {
  const value = inferWeekOneMonday(referenceDate.value + 'T00:00:00+08:00', referenceWeek.value);
  return value === undefined ? '' : shanghaiDayKey(value);
});
function applyUndergraduateTimes() {
  for (const row of times.value) {
    const time = undergraduateSectionTimes.find((time) => time.section === row.section);
    if (time) {
      row.start = clock(time.startMinute);
      row.end = clock(time.endMinute);
    }
  }
}
async function removeTerm() {
  const context = settingsContext.value;
  if (!context || !guardCurrent(context)) {
    store.error = '资料库已变化，请重新打开学期设置。';
    return;
  }
  const name = terms.value.find((t) => t.id === context.id)?.name ?? '此学期';
  if (
    !(await store.confirm(
      '移除「' + name + '」的课表？',
      '仅移除上课时段与学期设置。课程、资料和计划会保留；可重新导入课表。',
      '移除课表',
    ))
  )
    return;
  const result = await store.change(
    () => api.deleteTimetableTerm(context.id, { root: context.root, revision: context.revision }),
    '已移除课表，课程与资料已保留',
  );
  if (result) editing.value = false;
}
async function save() {
  const context = settingsContext.value;
  if (!context || !guardCurrent(context)) throw new Error('资料库已变化，请重新打开学期设置。');
  const sections = times.value
    .filter((t) => t.start || t.end)
    .map((t) => {
      if (!t.start || !t.end) throw new Error('每个节次需同时填写开始和结束时间');
      const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
      return { section: t.section, startMinute: minutes(t.start), endMinute: minutes(t.end) };
    });
  const result = await store.change(
    () =>
      api.saveTimetableSettings(
        context.id,
        {
          weekOneMonday: monday.value ? monday.value + 'T00:00:00+08:00' : null,
          weekCount: weekCount.value,
          endDate: endDate.value ? endDate.value + 'T00:00:00+08:00' : null,
          sectionTimes: sections,
        },
        { root: context.root, revision: context.revision },
      ),
    '学期设置已保存',
  );
  if (result) editing.value = false;
}
async function importJSON() {
  const result = await store.run(() => api.importTimetable());
  if (result) {
    store.accept(result.snapshot);
    selected.value = result.summary.termID;
    store.status = `已导入 ${result.summary.meetingsImported} 个上课时段，新建 ${result.summary.coursesCreated} 门课程`;
    if (term.value?.weekOneMonday == null) openSettings();
  }
}
async function cancel(item: TimetableOccurrence) {
  const t = term.value,
    expected = guard();
  if (!t || !expected) return;
  if (
    await store.confirm(
      '取消这次课程？',
      `${item.meeting.title} · ${shanghaiDayKey(item.date)}。仅取消本次，可在下方恢复。`,
      '取消本次',
    )
  ) {
    if (!guardCurrent(expected)) {
      store.error = '资料库已变化，请重新确认取消。';
      return;
    }
    await store.change(
      () => api.cancelTimetableClass(t.id, item.meeting.id, item.originalDate, undefined, expected),
      '本次课程已取消',
    );
  }
}
function monthVisible(item: TimetableOccurrence) {
  return (
    (term.value?.meetings.find((m) => m.id === item.meeting.id)?.showInMonth ??
      item.meeting.showInMonth) === true
  );
}
async function setMonthVisible(item: TimetableOccurrence, event: Event) {
  if (!term.value) return;
  const visible = (event.target as HTMLInputElement).checked;
  await store.change(
    () => api.setTimetableMeetingMonthVisible(term.value!.id, item.meeting.id, visible, guard()),
    visible ? '该课程时段已加入月历' : '该课程时段已移出月历',
  );
}
function openMove(item: TimetableOccurrence) {
  moveGuard.value = guard();
  const range = meetingTimeRange(item.meeting, term.value!.sectionTimes);
  Object.assign(moveForm, {
    date: shanghaiDayKey(item.date),
    startSection: item.meeting.startSection,
    sectionCount: item.meeting.sectionCount,
    classroom: item.meeting.classroom,
    customTime: item.meeting.startMinuteOverride != null || item.meeting.endMinuteOverride != null,
    start: range ? clock(range.start) : '',
    end: range ? clock(range.end) : '',
  });
  moving.value = item;
}
const moveValidation = computed(() => {
  if (!moving.value) return '';
  if (
    !moveForm.date ||
    !term.value ||
    timetableWeek(term.value, moveForm.date + 'T00:00:00+08:00') === undefined
  )
    return '目标日期须在已设置的学期范围内。';
  if (
    !Number.isInteger(moveForm.startSection) ||
    !Number.isInteger(moveForm.sectionCount) ||
    moveForm.startSection < 1 ||
    moveForm.sectionCount < 1 ||
    moveForm.startSection + moveForm.sectionCount - 1 > 30
  )
    return '课程节次须在第 1–30 节内。';
  if (moveForm.customTime && (!moveForm.start || !moveForm.end || moveForm.end <= moveForm.start))
    return '请填写完整的开始和结束时间，结束须晚于开始。';
  return '';
});
async function saveMove() {
  const item = moving.value,
    t = term.value;
  if (!item || !t || moveValidation.value) return;
  if (!guardCurrent(moveGuard.value)) {
    store.error = '资料库已变化，请关闭并重新打开调整窗口。';
    return;
  }
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const value = await store.change(
    () =>
      api.rescheduleTimetableClass(
        t.id,
        item.meeting.id,
        item.originalDate,
        {
          date: moveForm.date + 'T00:00:00+08:00',
          startSection: moveForm.startSection,
          sectionCount: moveForm.sectionCount,
          classroom: moveForm.classroom,
          ...(moveForm.customTime
            ? { startMinute: minutes(moveForm.start), endMinute: minutes(moveForm.end) }
            : {}),
        },
        { ...moveGuard.value! },
      ),
    '本次课程已调整',
  );
  if (value) {
    ui.day = moveForm.date;
    moving.value = null;
  }
}
async function restoreMove(id: string) {
  const t = term.value,
    expected = guard();
  if (!t) return;
  const move = t.reschedules.find((r) => r.id === id);
  if (!move) return;
  if (
    await store.confirm(
      '还原这次调课？',
      `${move.meeting.title} 将恢复为 ${shanghaiDayKey(move.originalDate)} 的原始安排。`,
      '还原调课',
    )
  ) {
    if (!guardCurrent(expected)) {
      store.error = '资料库已变化，请重新确认还原。';
      return;
    }
    const value = await store.change(
      () => api.restoreTimetableMove(t.id, id, expected),
      '本次调课已还原',
    );
    if (value) ui.day = shanghaiDayKey(move.originalDate);
  }
}
</script>
<template>
  <section
    @wheel="scheduleWheel"
    class="workspace timetable-workspace schedule-workspace"
    :data-view="scheduleMode"
    :data-day="ui.day"
    :data-selected-day="selectedDay ?? ''"
  >
    <Modal
      v-if="planListOpen"
      title="计划列表"
      :width="900"
      class="schedule-plan-list"
      @close="planListOpen = false"
    >
      <PlansView embedded @close="planListOpen = false" />
    </Modal>
    <Modal v-if="datePickerOpen" title="跳转到日期" :width="320" @close="datePickerOpen = false">
      <form
        class="form-stack"
        @submit.prevent="
          selectDay(dateDraft);
          datePickerOpen = false;
        "
      >
        <label>日期<input v-model="dateDraft" type="date" required aria-label="跳转日期" /></label>
        <div class="dialog-actions">
          <button type="button" @click="datePickerOpen = false">取消</button
          ><button class="primary">跳转</button>
        </div>
      </form>
    </Modal>
    <ScheduleQuickAdd v-if="quickPlan" v-bind="quickPlan" @close="quickPlan = undefined" />
    <aside class="schedule-options" :inert="planListOpen" aria-label="计划选项与当天安排">
      <div class="schedule-options-heading">
        <header class="workspace-header">
          <div class="heading-block">
            <h1>计划</h1>
          </div>
          <div class="toolbar-controls">
            <button
              class="icon-button"
              title="当前时间游标"
              aria-label="当前时间游标设置"
              @click="cursorEditing = true"
            >
              <Clock :size="17" />
            </button>
            <button title="计划列表" aria-label="计划列表视图" @click="planListOpen = true">
              <List :size="15" /></button
            ><button title="网站读取" aria-label="网站读取" @click="emit('website')">
              <Globe :size="15" /></button
            ><button
              title="导入课表 JSON"
              aria-label="导入课表 JSON"
              class="primary"
              @click="importJSON"
            >
              <Download :size="15" />
            </button>
            <button v-if="term" title="学期与作息设置" aria-label="学期设置" @click="openSettings">
              <Settings2 :size="16" /><span class="visually-hidden">学期设置</span>
            </button>
          </div>
        </header>
        <div class="schedule-view-switch segmented" role="group" aria-label="计划视图">
          <button
            :class="{ active: scheduleMode === 'month' }"
            :aria-pressed="scheduleMode === 'month'"
            aria-label="计划月历视图"
            @click="ui.openSchedule('month')"
          >
            月
          </button>
          <button
            :class="{ active: scheduleMode === 'week' }"
            :aria-pressed="scheduleMode === 'week'"
            aria-label="查看课表"
            @click="ui.openSchedule('week')"
          >
            周
          </button>
          <button
            :class="{ active: scheduleMode === 'agenda' }"
            :aria-pressed="scheduleMode === 'agenda'"
            aria-label="计划日程视图"
            @click="ui.openSchedule('agenda')"
          >
            日
          </button>
        </div>
      </div>
      <div class="schedule-options-scroll">
        <div class="filter-bar schedule-filters">
          <select v-choice v-model="selected" aria-label="课表学期" :disabled="!terms.length">
            <option v-if="scheduleMode !== 'week' || !terms.length" value="">全部学期</option>
            <option v-for="t in terms" :key="t.id" :value="t.id">{{ t.name }}</option>
          </select>
          <select v-choice v-model="filters.courseID" aria-label="计划课程筛选">
            <option value="">全部课程</option>
            <option v-for="c in courses" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
          <select v-choice v-model="filters.filter" aria-label="计划状态筛选">
            <option value="active">全部计划</option>
            <option value="pending">待完成</option>
            <option value="unscheduled">待安排</option>
            <option value="completed">已完成</option>
            <option value="cancelled">已取消</option>
          </select>
          <input v-model="filters.query" aria-label="搜索计划" placeholder="搜索计划与课程" />
          <div class="schedule-kind-toggles">
            <label class="check-label"
              ><input type="checkbox" v-model="filters.showsFixed" />固定</label
            ><label class="check-label"><input type="checkbox" v-model="showPlans" />活动</label>
          </div>
        </div>
        <template v-if="scheduleMode === 'week'">
          <div class="schedule-adjustments">
            <label class="schedule-switch">
              <span>编辑固定计划</span>
              <input
                type="checkbox"
                aria-label="编辑固定课程与计划"
                v-model="fixedEditing"
                :disabled="!filters.showsFixed"
              />
            </label>
            <label class="schedule-switch quick-plan-toggle">
              <span>允许快捷计划</span>
              <input
                type="checkbox"
                aria-label="允许快捷添加计划"
                :checked="store.state.allowQuickPlans !== false"
                :disabled="!!store.busy"
                @change="toggleQuickPlans"
              />
            </label>
          </div>
          <div
            v-if="chosen"
            class="timeline-selection"
            :style="chosen ? { '--selected-event-color': chosen.color } : undefined"
            aria-label="选中时间安排"
          >
            <template v-if="chosen">
              <div class="selection-heading">
                <strong>{{ chosen.title }}</strong>
                <button class="icon-button" aria-label="取消选中计划" @click="clearSelection">
                  <X :size="14" />
                </button>
              </div>
              <span
                >{{ clock(chosen.range.start) }} – {{ clock(chosen.range.end) }} ·
                {{ chosen.location }}</span
              >
              <template v-if="!chosen.clipped">
                <div v-for="edge in ['start', 'end'] as const" :key="edge" class="selection-edge">
                  <span>{{ edge === 'start' ? '开始' : '结束' }}</span
                  ><time>{{ clock(chosen.range[edge]) }}</time>
                  <button
                    :aria-label="(edge === 'start' ? '开始' : '结束') + '提前1分钟'"
                    :disabled="!canNudge(chosen, -1, 0, edge)"
                    @click="nudgeChosen(-1, 0, edge)"
                  >
                    <Minus :size="13" />
                  </button>
                  <button
                    :aria-label="(edge === 'start' ? '开始' : '结束') + '推迟1分钟'"
                    :disabled="!canNudge(chosen, 1, 0, edge)"
                    @click="nudgeChosen(1, 0, edge)"
                  >
                    <Plus :size="13" />
                  </button>
                </div>
                <div class="selection-moves">
                  <button
                    title="整体前一天"
                    aria-label="整体前一天"
                    :disabled="!canNudge(chosen, 0, -1)"
                    @click="nudgeChosen(0, -1)"
                  >
                    <ChevronLeft :size="14" />
                  </button>
                  <button
                    title="整体提前10分钟"
                    aria-label="整体提前10分钟"
                    :disabled="!canNudge(chosen, -10)"
                    @click="nudgeChosen(-10)"
                  >
                    <ArrowUp :size="14" />
                  </button>
                  <button
                    title="整体推迟10分钟"
                    aria-label="整体推迟10分钟"
                    :disabled="!canNudge(chosen, 10)"
                    @click="nudgeChosen(10)"
                  >
                    <ArrowDown :size="14" />
                  </button>
                  <button
                    title="整体后一天"
                    aria-label="整体后一天"
                    :disabled="!canNudge(chosen, 0, 1)"
                    @click="nudgeChosen(0, 1)"
                  >
                    <ChevronRight :size="14" />
                  </button>
                </div>
              </template>
              <button v-if="chosen.plan" @click="editingOccurrence = chosen.plan">编辑详情</button>
              <template v-if="chosen.course">
                <label class="meeting-month-toggle"
                  ><input
                    type="checkbox"
                    :checked="monthVisible(chosen.course)"
                    :disabled="!!store.busy"
                    @change="setMonthVisible(chosen.course, $event)"
                    :aria-label="'月历显示 ' + chosen.title"
                  />月历显示</label
                >
                <button @click="openMeeting(chosen.course.meeting.id, chosen.course)">
                  课程详情</button
                ><button @click="openMove(chosen.course)" :disabled="!!store.busy">调整本次</button>
                <button @click="cancel(chosen.course)" :disabled="!!store.busy">取消本次</button>
                <button
                  v-if="chosen.course.rescheduleID"
                  @click="restoreMove(chosen.course.rescheduleID)"
                  :disabled="!!store.busy"
                >
                  还原调课
                </button>
              </template>
              <span v-if="chosen.clipped" class="small muted">跨天安排请打开详情调整</span>
              <span v-else-if="chosen.fixed && !fixedEditing" class="small muted"
                >固定计划已锁定</span
              >
            </template>
            <span v-else class="muted small">选择安排查看详情</span>
          </div>
          <p v-if="timelineDays.some((d) => d.withoutTime.length)" class="schedule-notice">
            部分课程缺少节次时间，可在学期设置中补充。
          </p>
        </template>
        <p v-if="term && term.weekOneMonday == null" class="schedule-notice">
          此学期尚未设置开学日期。周视图按周次显示课程，设置日期后再与活动计划对应。
        </p>
        <p
          v-else-if="scheduleMode === 'week' && term && academicWeek == null"
          class="schedule-notice"
        >
          当前日期在学期之外，活动计划仍可正常安排。
        </p>
        <p v-if="scheduleMode === 'month'" class="schedule-notice">
          默认显示 DDL，其他安排可在详情中加入月历。
        </p>
        <button
          v-if="store.snapshot?.canUndoTimetable"
          class="undo-timetable"
          :disabled="!!store.busy"
          @click="undoTimetable"
        >
          <Undo2 :size="14" />撤销上次课表修改
        </button>
        <button
          v-if="store.snapshot?.canUndoPlan"
          class="undo-timetable"
          :disabled="!!store.busy"
          @click="undoPlan"
        >
          <Undo2 :size="14" />撤销计划修改
        </button>
        <div
          class="selected-day-plans"
          role="complementary"
          :aria-label="hasDaySelection ? '选中日期安排' : '计划概览'"
        >
          <strong v-if="hasDaySelection">{{ selectedLabel }}</strong>
          <p v-else class="muted small">
            {{ undatedWeek ? '设置开学日期后可查看当天安排。' : '选择日期查看安排。' }}
          </p>
          <ScheduleEventRows
            v-if="hasDaySelection"
            :events="selectedEvents"
            compact
            :month="scheduleMode === 'month'"
            :busy="!!store.busy"
            @status="eventStatus"
            @open="openEvent"
          />
          <p v-if="hasDaySelection && !selectedEvents.length" class="muted small">
            {{ scheduleMode === 'month' ? '这一天没有月历条目。' : '这一天没有安排。' }}
          </p>
          <template v-if="freeMeetings.length"
            ><h3>未定时课程</h3>
            <button
              v-for="meeting in freeMeetings"
              :key="meeting.id"
              class="loose-plan"
              :aria-label="'查看未定时课程 ' + meeting.title"
              @click="openMeeting(meeting.id)"
            >
              <strong>{{ meeting.title }}</strong
              ><small>{{ meeting.teacher }} · 自由时间</small>
            </button></template
          >
          <template v-if="loosePlans.length"
            ><h3>{{ filters.filter === 'active' ? '待安排' : '筛选计划' }}</h3>
            <button
              v-for="task in loosePlans"
              :key="task.id"
              class="loose-plan"
              @click="editingTask = task"
            >
              <strong>{{ task.title }}</strong
              ><small>{{
                task.cancelledAt
                  ? '含已取消的安排'
                  : task.completedAt
                    ? '已完成'
                    : readPlan(toRaw(task)).hasExecutionTime
                      ? '查看计划详情'
                      : '尚未安排时间'
              }}</small>
            </button></template
          >
        </div>
        <details
          v-if="
            scheduleMode === 'week' &&
            term &&
            (term.reschedules.length || term.cancellations.length)
          "
          class="timetable-history"
        >
          <summary>调课与停课记录</summary>
          <template v-if="term.reschedules.length"
            ><h3>调课记录</h3>
            <div v-for="r in term.reschedules" :key="r.id" class="cancel-row">
              <span
                >{{ shanghaiDayKey(r.originalDate) }} → {{ shanghaiDayKey(r.date) }} ·
                {{ r.meeting.title }}</span
              ><button @click="restoreMove(r.id)">还原调课</button>
            </div></template
          ><template v-if="term.cancellations.length"
            ><h3>停课记录</h3>
            <div v-for="c in term.cancellations" :key="c.id" class="cancel-row">
              <span
                >{{ shanghaiDayKey(c.date) }} · {{ c.title }}
                <span class="muted">{{ c.reason }}</span></span
              ><button
                @click="
                  store.change(() => api.restoreTimetableClass(term!.id, c.id), '已恢复本次课程')
                "
              >
                恢复课程
              </button>
            </div></template
          >
        </details>
      </div>
    </aside>
    <TaskEditor v-if="editingTask" :task="editingTask" @close="editingTask = undefined" />
    <TaskEditor
      v-if="creatingPlan"
      :initial-date="creatingPlan.day"
      :initial-course-i-d="creatingPlan.courseID"
      :initial-preset="creatingPlan.preset"
      :initial-start="creatingPlan.start"
      :initial-end="creatingPlan.end"
      @close="creatingPlan = undefined"
    />
    <TaskEditor
      v-if="editingOccurrence"
      :task="store.state.tasks.find((t) => t.id === editingOccurrence!.task.id)"
      :occurrence="editingOccurrence"
      @close="editingOccurrence = undefined"
    />
    <ScheduleCursorEditor v-if="cursorEditing" @close="cursorEditing = false" />
    <div class="schedule-datebar" :inert="planListOpen">
      <button
        class="icon-button"
        :aria-label="
          scheduleMode === 'month' ? '上个月' : scheduleMode === 'agenda' ? '上一天' : '上一周'
        "
        :disabled="undatedWeek && week <= 1"
        @click="shiftDate(-1)"
      >
        <ChevronLeft :size="17" />
      </button>
      <select
        v-if="scheduleMode === 'week' && term"
        v-choice
        class="academic-week-select"
        aria-label="课表周次"
        :value="academicWeek != null || undatedWeek ? week : ''"
        @change="week = Number(($event.target as HTMLSelectElement).value)"
      >
        <option v-if="academicWeek == null && !undatedWeek" value="" disabled>学期外</option>
        <option v-for="n in term.weekCount" :key="n" :value="n">第 {{ n }} 周</option>
      </select>
      <strong v-if="!undatedWeek" class="schedule-date-title">{{ dateTitle }}</strong>
      <button
        class="icon-button"
        :aria-label="
          scheduleMode === 'month' ? '下个月' : scheduleMode === 'agenda' ? '下一天' : '下一周'
        "
        :disabled="undatedWeek && week >= (term?.weekCount ?? 1)"
        @click="shiftDate(1)"
      >
        <ChevronRight :size="17" />
      </button>
      <span class="spacer" /><button
        class="icon-button"
        aria-label="拍摄课表并复制 PNG"
        title="复制当前周为 PNG，不含右侧计划栏"
        :disabled="scheduleMode !== 'week' || capturingWeek"
        @click="copyWeek"
      >
        <Camera :size="17" />
      </button>
      <div class="schedule-create">
        <button aria-label="新建计划" @click="createPlan('timed')">
          <Plus :size="16" /><span class="create-label">新建计划</span>
        </button>
        <div class="create-options" @keydown.esc.stop="createMenu = false">
          <button
            class="icon-button"
            aria-label="更多新建计划方式"
            :aria-expanded="createMenu"
            aria-haspopup="menu"
            @click="
              createMenu = !createMenu;
              createMenuPosition = {
                top:
                  ($event.currentTarget as HTMLElement).getBoundingClientRect().bottom + 6 + 'px',
                left:
                  Math.max(
                    8,
                    ($event.currentTarget as HTMLElement).getBoundingClientRect().right - 180,
                  ) + 'px',
              };
            "
          >
            <ChevronDown :size="16" /></button
          ><template v-if="createMenu"
            ><div class="create-dismiss" @click="createMenu = false" />
            <div class="create-menu" role="menu" :style="createMenuPosition">
              <button role="menuitem" @click="createPlan('empty')">新建“空”</button
              ><button role="menuitem" @click="createPlan('allDay')">添加全天安排</button>
            </div></template
          >
        </div>
      </div>
      <button :disabled="undatedWeek" @click="selectDay(shanghaiDayKey(swiftNow()))">
        {{ scheduleMode === 'week' ? '本周' : '今天' }}
      </button>
      <button
        class="icon-button"
        aria-label="跳转到日期"
        title="跳转到日期"
        :disabled="undatedWeek"
        @click="
          dateDraft = ui.day;
          datePickerOpen = true;
        "
      >
        <CalendarDays :size="17" />
      </button>
    </div>
    <Transition name="schedule-mode" mode="out-in" @after-enter="revealDaySection">
      <PlanMonthCalendar
        v-if="scheduleMode === 'month'"
        :inert="planListOpen"
        v-model:day="ui.day"
        :today="today"
        :events="monthEvents"
        @open-day="openDay"
      />
      <div
        v-else-if="scheduleMode === 'agenda'"
        ref="agendaScroll"
        key="agenda"
        :inert="planListOpen"
        class="schedule-day-view"
      >
        <header>
          <div>
            <h2>{{ selectedLabel }}</h2>
            <p class="muted small">
              {{ selectedEvents.filter((e) => !e.deadline).length }} 项安排 ·
              {{ selectedEvents.filter((e) => e.deadline).length }} 个 DDL
            </p>
          </div>
        </header>
        <p v-if="!selectedEvents.length && !dayShowsCursor" class="schedule-day-empty">
          这一天没有符合条件的安排
        </p>
        <section
          v-for="section in daySections"
          v-show="
            selectedEvents.some((e) => e.section === section.id) ||
            (section.id === 'timed' && dayShowsCursor)
          "
          :key="section.id"
          :aria-label="section.title"
          :data-section="section.id"
          class="schedule-day-section"
        >
          <h3>{{ section.title }}</h3>
          <ScheduleEventRows
            :events="
              selectedEvents.filter(
                (e) =>
                  e.section === section.id &&
                  (section.id !== 'timed' || !dayShowsCursor || dateMs(e.date) <= cursorTime.ms),
              )
            "
            :busy="!!store.busy"
            @open="openEvent"
            @status="eventStatus"
          />
          <template v-if="section.id === 'timed' && dayShowsCursor">
            <ScheduleTimeCursor :settings="cursor" :label="cursorTime.label" />
            <ScheduleEventRows
              :events="
                selectedEvents.filter(
                  (e) => e.section === 'timed' && dateMs(e.date) > cursorTime.ms,
                )
              "
              :busy="!!store.busy"
              @open="openEvent"
              @status="eventStatus"
            />
          </template>
        </section>
      </div>
      <template v-else>
        <div
          class="timetable-scroll timeline-canvas"
          key="week"
          :inert="planListOpen"
          ref="scroll"
          @scroll="clearDrag"
        >
          <div
            class="week-viewport"
            :class="{ 'capturing-week': capturingWeek }"
            @pointerdown="clearCanvasSelection"
          >
            <div ref="weekStrip" class="week-strip">
              <div
                v-for="page in weekPages"
                :key="page.offset"
                :class="[
                  page.offset === 0 ? 'timeline-board' : 'timeline-ghost-board',
                  { 'is-dragging': drag?.active, 'week-neighbor': page.offset !== 0 },
                ]"
                :inert="page.offset !== 0"
                :aria-hidden="page.offset !== 0 ? true : undefined"
                :style="{ left: page.offset * 100 + '%' }"
              >
                <div class="timeline-header">
                  <span class="timeline-label" title="按北京时间显示"
                    ><span>时间</span><span>节次</span></span
                  >
                  <div
                    v-for="day in page.days"
                    :key="day.weekday"
                    class="weekday-heading"
                    :class="{ selected: day.key === selectedDay, today: day.key === today }"
                    @click.self="day.key && selectDay(day.key)"
                  >
                    <button
                      :aria-label="'选择日期 ' + day.key"
                      :aria-pressed="day.key === selectedDay"
                      :disabled="day.day === undefined"
                      @click="selectDay(day.key)"
                    >
                      <strong>{{ day.weekday }}</strong
                      ><i v-if="day.key === today" class="today-dot" />
                    </button>
                    <div class="weekday-date" v-if="day.key">
                      <button :aria-label="'选择 ' + day.key" @click="selectDay(day.key)">
                        {{ Number(day.key.slice(5, 7)) }}/{{ Number(day.key.slice(8)) }}
                      </button>
                      <button
                        v-for="band in ['allDay', 'deadlines'] as const"
                        :key="band"
                        v-show="
                          day.untimed.some((p) =>
                            band === 'deadlines' ? p.isDeadline : p.isAllDay && !p.isDeadline,
                          )
                        "
                        class="weekday-marker-button"
                        :class="{ deadline: band === 'deadlines' }"
                        :aria-label="`${day.key} ${band === 'deadlines' ? 'DDL' : '全天安排'}，查看日程`"
                        :title="
                          day.untimed
                            .filter((p) =>
                              band === 'deadlines' ? p.isDeadline : p.isAllDay && !p.isDeadline,
                            )
                            .map((p) => p.task.title)
                            .join('、')
                        "
                        @click="openBand(day.key, band)"
                      >
                        <i />
                      </button>
                    </div>
                  </div>
                </div>
                <div
                  class="timeline-body"
                  :ref="
                    (el) => {
                      if (page.offset === 0) timelineBody = el as HTMLElement | undefined;
                    }
                  "
                >
                  <div class="timeline-axis">
                    <span
                      v-if="(timeline.times[0]?.startMinute ?? 0) > 0"
                      class="axis-break"
                      :style="{
                        top: '0px',
                        height: timeline.y(timeline.times[0]?.startMinute ?? 0) + 'px',
                      }"
                      >早间</span
                    >
                    <span
                      v-if="(timeline.times.at(-1)?.endMinute ?? 1440) < 1440"
                      class="axis-break"
                      :style="{
                        top: timeline.y(timeline.times.at(-1)?.endMinute ?? 1440) + 'px',
                        height:
                          timeline.height -
                          timeline.y(timeline.times.at(-1)?.endMinute ?? 1440) +
                          'px',
                      }"
                      >夜间</span
                    >
                    <template v-for="s in timeline.times" :key="s.section">
                      <span class="axis-time" :style="{ top: timeline.y(s.startMinute) + 'px' }">{{
                        !term || term.sectionTimes.some((t) => t.section === s.section)
                          ? clock(s.startMinute)
                          : ''
                      }}</span>
                      <span
                        class="axis-section"
                        :style="{
                          top: timeline.y(s.startMinute) + 'px',
                          height: timeline.y(s.endMinute) - timeline.y(s.startMinute) + 'px',
                        }"
                        >{{ s.section }}</span
                      >
                    </template>
                    <span
                      v-if="timeline.lunch"
                      class="axis-break"
                      :style="{
                        top: timeline.y(timeline.lunch.start) + 'px',
                        height:
                          timeline.y(timeline.lunch.end) - timeline.y(timeline.lunch.start) + 'px',
                      }"
                      >午休</span
                    >
                  </div>
                  <div
                    :ref="
                      (el) => {
                        if (page.offset === 0) grid = el as HTMLElement | undefined;
                      }
                    "
                    class="timeline-grid"
                    :style="{ height: timeline.height + 'px' }"
                  >
                    <div
                      v-for="day in page.days"
                      :key="day.weekday"
                      :class="[
                        page.offset === 0 ? 'timeline-day' : 'timeline-ghost-day',
                        {
                          outside: day.day === undefined && !undatedWeek,
                          selected: day.key === selectedDay,
                          today: day.key === today,
                        },
                      ]"
                      :data-day="day.key"
                      :tabindex="undatedWeek ? -1 : 0"
                      role="group"
                      :aria-label="
                        undatedWeek
                          ? day.weekday + '未关联日期课程'
                          : day.key + ' 时间网格，拖动空白处新建安排'
                      "
                      @pointerdown="startCreation($event, day.key)"
                      @lostpointercapture="clearDrag"
                      @keydown.enter.self.prevent="!undatedWeek && createPlan('empty', day.key)"
                    >
                      <div
                        v-for="band in restBands"
                        :key="band.start"
                        class="timeline-rest-band"
                        :style="{
                          top: timeline.y(band.start) + 'px',
                          height: timeline.y(band.end) - timeline.y(band.start) + 'px',
                        }"
                      />
                      <div
                        v-if="creation?.day === day.key && creation.active && creation.range"
                        class="creation-preview"
                        :style="{
                          top: timeline.y(creation.range.start) + 'px',
                          height:
                            Math.max(
                              16,
                              timeline.y(creation.range.end) - timeline.y(creation.range.start),
                            ) + 'px',
                        }"
                      >
                        空 · {{ clock(creation.range.start) }}–{{ clock(creation.range.end) }}
                      </div>
                      <div
                        v-for="minute in timeline.gridMinutes"
                        :key="minute"
                        class="timeline-rule"
                        :style="{ top: timeline.y(minute) + 'px' }"
                        :data-minute="minute"
                      />
                      <ScheduleTimeCursor
                        v-if="cursorTime.day === day.key && day.day !== undefined"
                        class="week-time-cursor"
                        :settings="cursor"
                        :label="cursorTime.label"
                        :style="{ top: timeline.y(cursorTime.minute) - 12 + 'px' }"
                      />
                      <template v-for="item in day.events" :key="item.id">
                        <button
                          :class="[
                            page.offset === 0 ? 'timeline-event' : 'timeline-ghost-event',
                            {
                              'compact-card': item.height < 24,
                              completed: item.completed,
                              selected: page.offset === 0 && chosen?.id === item.id,
                              locked: item.clipped || (item.fixed && !fixedEditing),
                              dragging:
                                drag?.active && drag.edge === 'move' && drag.event.id === item.id,
                            },
                          ]"
                          :style="eventStyle(item)"
                          :data-event-id="item.id"
                          :data-kind="item.course || item.virtualMeetingID ? 'course' : 'plan'"
                          :data-start="item.range.start"
                          :data-end="item.range.end"
                          :data-lane="item.lane"
                          :data-lanes="item.laneCount"
                          :disabled="!!store.busy"
                          :aria-label="
                            item.virtualMeetingID
                              ? '查看未关联日期课程 ' + item.title
                              : item.title +
                                '，' +
                                clock(item.range.start) +
                                '–' +
                                clock(item.range.end)
                          "
                          :title="
                            item.title +
                            ' · ' +
                            clock(item.range.start) +
                            '–' +
                            clock(item.range.end) +
                            ' · ' +
                            item.location +
                            (item.clipped
                              ? ' · 跨天安排，请双击编辑完整时间'
                              : item.fixed && !fixedEditing
                                ? ' · 开启编辑固定课程与计划后可拖动'
                                : ' · 拖动调整本次时间')
                          "
                          @pointerdown="startDrag($event, item)"
                          @click="chooseEvent(item)"
                          @keydown="timeKey($event, item)"
                          @dblclick="
                            item.virtualMeetingID
                              ? openMeeting(item.virtualMeetingID)
                              : item.course
                                ? openMeeting(item.course.meeting.id, item.course)
                                : (editingOccurrence = item.plan)
                          "
                          @lostpointercapture="clearDrag"
                        >
                          <strong v-if="item.height >= 12">{{ item.title }}</strong
                          ><small v-if="item.height >= 48" class="card-detail"
                            ><span v-if="!item.location" class="card-time"
                              >{{ clock(item.range.start) }}–{{ clock(item.range.end) }}</span
                            ><span v-if="item.location" class="card-location">{{
                              item.location
                            }}</span></small
                          >
                        </button>
                        <template
                          v-if="
                            page.offset === 0 &&
                            chosen?.id === item.id &&
                            !item.clipped &&
                            (!item.fixed || fixedEditing) &&
                            item.height >= 12
                          "
                        >
                          <button
                            v-for="edge in ['start', 'end'] as const"
                            :key="edge"
                            class="timeline-resize"
                            :disabled="!!store.busy"
                            :class="edge"
                            :style="resizeStyle(item, edge)"
                            :aria-label="
                              (edge === 'start' ? '调整开始边界 ' : '调整结束边界 ') + item.title
                            "
                            :title="
                              (edge === 'start' ? '调整开始' : '调整结束') +
                              '；方向键或 +/- 微调 1 分钟'
                            "
                            @pointerdown.stop="startDrag($event, item, edge)"
                            @lostpointercapture="clearDrag"
                            @keydown="timeKey($event, item, edge)"
                          >
                            <span />
                          </button>
                        </template>
                      </template>
                    </div>
                    <div
                      v-if="page.offset === 0 && drag?.active && drag.edge === 'move'"
                      class="timeline-drag-preview"
                      :class="{ completed: drag.event.completed }"
                      aria-hidden="true"
                      :style="{
                        '--event-color': drag.event.color,
                        left: drag.source.left + drag.translation.x + 'px',
                        top: drag.source.top + drag.translation.y + 'px',
                        width: drag.source.width + 'px',
                        height: drag.source.height + 'px',
                      }"
                    >
                      <strong>{{ drag.event.title }}</strong
                      ><small>{{
                        drag.event.location ||
                        `${clock(drag.event.range.start)}–${clock(drag.event.range.end)}`
                      }}</small>
                    </div>
                    <div
                      v-if="page.offset === 0 && drag?.active && drag.target"
                      class="timeline-drop"
                      :class="{ conflict: targetConflicts.length }"
                      :style="{
                        left: (drag.target.dayIndex * 100) / 7 + '%',
                        width: 100 / 7 + '%',
                        top: timeline.rect(drag.target.range).top + 'px',
                        height: timeline.rect(drag.target.range).height + 'px',
                      }"
                      aria-label="拖动目标"
                    >
                      <strong
                        >{{ clock(drag.target.range.start) }}–{{
                          clock(drag.target.range.end)
                        }}</strong
                      ><span v-if="targetConflicts.length"
                        >与 {{ targetConflicts.length }} 项重叠，保留并列</span
                      >
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div></template
      >
    </Transition>
    <ScheduleMeetingDetails
      v-if="meetingDetails"
      :term-i-d="meetingDetails.termID"
      :meeting-i-d="meetingDetails.meetingID"
      :occurrence="meetingDetails.occurrence"
      :selected-date="ui.day"
      :title="scheduleMode === 'month' ? '月历课程' : '课程详情'"
      @close="meetingDetails = undefined"
      @changed="meetingChanged"
      @linked-plan="(id, day) => createPlan('linked', day, id)"
      @open-week="
        (id) => {
          selected = id;
          meetingDetails = undefined;
          ui.openSchedule('week');
        }
      "
    />
    <Modal v-if="statusOperation" :title="statusTitle" @close="statusOperation = undefined"
      ><div class="form-stack">
        <p>{{ statusOperation.event.task.title }}</p>
        <label
          >作用范围<select v-choice v-model="statusScope" aria-label="作用范围">
            <option v-if="statusOperation.event.task.repeatRule" value="thisOccurrence">
              仅本次
            </option>
            <option
              v-if="statusOperation.event.task.repeatRule && statusOperation.action === 'cancel'"
              value="thisAndFuture"
            >
              本次及以后
            </option>
            <option value="all">整组计划</option>
          </select></label
        >
        <div class="dialog-actions">
          <button @click="statusOperation = undefined">取消</button
          ><button class="primary" :disabled="!!store.busy" @click="applyStatus">
            {{
              statusOperation.action === 'complete'
                ? '确认完成'
                : statusOperation.action === 'cancel'
                  ? '确认取消'
                  : '恢复待完成'
            }}
          </button>
        </div>
      </div></Modal
    >
    <Modal v-if="moving" title="调整本次课程" @close="moving = null"
      ><form class="form-stack" @submit.prevent="saveMove">
        <h3>{{ moving.meeting.title }}</h3>
        <p class="muted">
          原定 {{ shanghaiDayKey(moving.originalDate) }}。仅调整这一次，其他周次保留。
        </p>
        <label>调至日期（北京时间）<input type="date" v-model="moveForm.date" required /></label>
        <div class="form-row">
          <label
            >起始节次<input
              type="number"
              v-model.number="moveForm.startSection"
              min="1"
              max="30"
              required /></label
          ><label
            >持续节数<input
              type="number"
              v-model.number="moveForm.sectionCount"
              min="1"
              :max="31 - moveForm.startSection"
              required
          /></label>
        </div>
        <label>教室<input v-model="moveForm.classroom" maxlength="500" /></label
        ><label class="check-label"
          ><input type="checkbox" v-model="moveForm.customTime" />使用自定义时间</label
        >
        <div v-if="moveForm.customTime" class="form-row">
          <label>上课时间<input type="time" v-model="moveForm.start" required /></label
          ><label>下课时间<input type="time" v-model="moveForm.end" required /></label>
        </div>
        <p v-else class="field-note">按学期节次设置显示上课时间。</p>
        <p v-if="moveValidation" class="warning-banner">{{ moveValidation }}</p>
        <div class="dialog-actions">
          <span class="spacer" /><button type="button" @click="moving = null">取消</button
          ><button class="primary" :disabled="!!store.busy || !!moveValidation">
            保存本次调整
          </button>
        </div>
      </form></Modal
    ><Modal v-if="editing" title="学期设置" @close="editing = false"
      ><form class="form-stack" @submit.prevent="store.run(save)">
        <label>第一周周一（北京时间）<input type="date" v-model="monday" /></label>
        <p class="field-note">留空时课表仅按周次展示，设置日期后与日历中的活动计划对应。</p>
        <details>
          <summary>按已知日期和周次推算</summary>
          <div class="form-stack reference-date">
            <label>参考日期<input type="date" v-model="referenceDate" /></label>
            <label
              >参考周次<input type="number" min="1" max="60" v-model.number="referenceWeek"
            /></label>
            <p v-if="inferredMonday" class="field-note">第 1 周周一：{{ inferredMonday }}</p>
            <button type="button" :disabled="!inferredMonday" @click="monday = inferredMonday">
              应用推算日期
            </button>
          </div>
        </details>
        <div class="form-row">
          <label
            >学期周数<input
              v-model.number="weekCount"
              type="number"
              min="1"
              max="60"
              required /></label
          ><label>结束日期（可选）<input v-model="endDate" type="date" /></label>
        </div>
        <p class="field-note">节次时间请依据本学期学校安排填写。留空时仍按节次展示。</p>
        <div class="section-time-actions">
          <strong>每节课的时间</strong>
          <button type="button" @click="applyUndergraduateTimes">填入本科作息</button>
          <button
            type="button"
            aria-label="清空作息"
            @click="
              times.forEach((row) => {
                row.start = '';
                row.end = '';
              })
            "
          >
            清空
          </button>
        </div>
        <div class="section-times">
          <div v-for="s in times" :key="s.section">
            <span>第 {{ s.section }} 节</span
            ><input type="time" v-model="s.start" :aria-label="`第${s.section}节开始时间`" /><span
              >至</span
            ><input type="time" v-model="s.end" :aria-label="`第${s.section}节结束时间`" />
          </div>
        </div>
        <button
          type="button"
          :disabled="times.length >= 30"
          @click="times.push({ section: times.length + 1, start: '', end: '' })"
        >
          添加节次
        </button>
        <div class="dialog-actions">
          <button type="button" class="danger-text" :disabled="!!store.busy" @click="removeTerm">
            移除此课表…
          </button>
          <span class="spacer" /><button type="button" @click="editing = false">取消</button
          ><button class="primary" :disabled="!!store.busy">保存学期设置</button>
        </div>
      </form></Modal
    >
  </section>
</template>
<style scoped>
.timeline-header > button.selected {
  background: var(--selection);
  color: var(--accent);
}
.selected-day-plans {
  padding: 14px 0;
  border-top: 1px solid var(--border);
  display: grid;
  gap: 8px;
}
.selected-day-plans button {
  text-align: left;
  white-space: normal;
}
.timeline-controls,
.timeline-selection {
  display: flex;
  align-items: center;
  gap: 15px;
  padding: 10px 22px;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  flex-wrap: wrap;
}
.timeline-controls label {
  display: flex;
  align-items: center;
  gap: 6px;
}
.timeline-selection {
  height: 58px;
  min-height: 58px;
  flex-shrink: 0;
  flex-wrap: nowrap;
  overflow-x: auto;
  gap: 8px;
  background: var(--surface);
}
.timeline-selection > strong {
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.timeline-selection > span {
  color: var(--muted);
  font-size: 11px;
}
:is(.timeline-board, .timeline-ghost-board) {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  background: var(--bg);
}
.timeline-header {
  display: grid;
  grid-template-columns: 76px repeat(7, minmax(0, 1fr));
  background: var(--surface);
  height: 66px;
  flex: none;
  border-bottom: 1px solid var(--border);
}
.timeline-header > button {
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--text);
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 9px 3px;
  border-left: 1px solid var(--border);
  font-size: 12px;
}
.timeline-header span,
.timeline-header small {
  font-size: 10px;
  color: var(--muted);
}
.timeline-label {
  padding: 22px 6px;
  text-align: center;
}
.timeline-body {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
}
.timeline-axis {
  width: 76px;
  position: relative;
  flex: none;
  background: var(--surface);
  font-size: 10px;
  color: var(--muted);
}
.axis-time {
  position: absolute;
  left: 5px;
  transform: translateY(-50%);
}
.axis-section {
  position: absolute;
  right: 5px;
  width: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
}
.axis-break {
  position: absolute;
  right: 3px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
}
.timeline-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  position: relative;
  flex: 1;
  touch-action: none;
}
:is(.timeline-day, .timeline-ghost-day) {
  position: relative;
  border-left: 1px solid var(--border);
  min-width: 0;
}
:is(.timeline-day, .timeline-ghost-day).outside,
.timeline-header .outside {
  background: repeating-linear-gradient(
    135deg,
    var(--surface),
    var(--surface) 6px,
    var(--bg) 6px,
    var(--bg) 12px
  );
}
.timeline-rule {
  position: absolute;
  left: 0;
  right: 0;
  border-top: 1px solid var(--border);
  pointer-events: none;
}
:is(.timeline-event, .timeline-ghost-event) {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-start;
  gap: 3px;
  min-height: 0;
  padding: 4px 5px;
  border: 0;
  border-left: 3px solid var(--event-color);
  border-radius: 3px;
  background: color-mix(in srgb, var(--event-color) 17%, var(--bg));
  overflow: hidden;
  white-space: normal;
  text-align: left;
  font-size: 11px;
  touch-action: none;
  user-select: none;
  cursor: grab;
}
:is(.timeline-event, .timeline-ghost-event) strong {
  font-size: 11px;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
:is(.timeline-event, .timeline-ghost-event) small,
:is(.timeline-event, .timeline-ghost-event) span {
  font-size: 9px;
  line-height: 1.2;
}
.timeline-resize {
  position: absolute;
  height: 6px;
  min-height: 0;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: ns-resize;
  z-index: 3;
  touch-action: none;
}
.timeline-resize span {
  width: 18px;
  height: 2px;
  background: var(--accent);
  border-radius: 2px;
}
.timeline-resize:hover:not(:disabled),
.timeline-resize:focus-visible {
  background: var(--accent-soft);
}
:is(.timeline-event, .timeline-ghost-event).locked {
  cursor: default;
}
:is(.timeline-event, .timeline-ghost-event).selected {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
:is(.timeline-event, .timeline-ghost-event).dragging {
  opacity: 0.2;
}
.timeline-drop {
  position: absolute;
  pointer-events: none;
  border: 2px dashed var(--accent);
  background: color-mix(in srgb, var(--accent) 15%, var(--bg));
  border-radius: 4px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 5px;
  font-size: 11px;
  z-index: 5;
  overflow: hidden;
}
.timeline-drop.conflict {
  border-color: #a76a1f;
  background: color-mix(in srgb, #ce9b43 20%, var(--bg));
}
.timeline-drop span {
  font-size: 10px;
}
.is-dragging {
  cursor: grabbing;
}
.timetable-scroll {
  overflow: auto;
  flex: 1;
  padding: 18px 22px;
}
.timetable-scroll.timeline-canvas {
  overflow: clip;
}
.meeting-month-toggle {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 10px;
}
.meeting-month-toggle input {
  width: 13px;
  height: 13px;
  margin: 0;
  accent-color: var(--accent);
}
.small-button {
  font-size: 10px;
  padding: 4px 6px;
  margin-top: 5px;
  align-self: flex-start;
}
.timetable-history {
  margin: 0 14px 14px;
  font-size: 12px;
}
.timetable-history summary {
  cursor: pointer;
  padding-block: 8px;
}
.timetable-history h3 {
  font-size: 12px;
  margin: 12px 0 8px;
}
.cancel-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0;
  font-size: 12px;
  border-bottom: 1px solid var(--border);
}
.week-input {
  width: 56px;
  padding: 5px;
}
.section-times {
  max-height: 220px;
  overflow: auto;
}
.section-times > div {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 7px 0;
  font-size: 12px;
}
.section-times input {
  max-width: 135px;
}
.empty-state.compact {
  min-height: 260px;
}

.undo-timetable {
  margin: 0 12px 10px;
  width: calc(100% - 24px);
  font-size: 11px;
}
.schedule-create {
  display: flex;
  gap: 4px;
}
.schedule-create > button {
  flex: 1;
  min-width: 0;
}
.create-options {
  position: relative;
}
.create-options > button {
  height: 100%;
}
.create-dismiss {
  position: fixed;
  inset: 0;
  z-index: 30;
}
.create-menu {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 0;
  z-index: 31;
  min-width: 170px;
  padding: 5px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface);
  box-shadow: 0 8px 24px #0002;
}
.create-menu button {
  border-radius: 5px;
  display: block;
  width: 100%;
  text-align: left;
  border: 0;
  background: transparent;
  font-size: 12px;
}
:is(.timeline-day, .timeline-ghost-day) {
  touch-action: none;
}
.creation-preview {
  position: absolute;
  left: 0;
  right: 0;
  pointer-events: none;
  z-index: 5;
  border: 1px dashed var(--accent);
  background: var(--selection);
  border-radius: 4px;
  font-size: 10px;
  padding: 4px;
  overflow: hidden;
}
</style>

<style scoped>
.week-time-cursor {
  position: absolute;
  left: 4px;
  right: 4px;
  z-index: 4;
}
.timeline-grid {
  overflow: clip;
}
</style>

<style scoped>
.week-viewport {
  overflow: clip;
  position: relative;
  height: 100%;
}
.week-strip {
  position: relative;
  transform: translate3d(0, 0, 0);
  height: 100%;
  will-change: transform;
}
.week-strip > :is(.timeline-board, .timeline-ghost-board) {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
}
.week-strip > .week-neighbor {
  position: absolute;
  top: 0;
  pointer-events: none;
}
:is(.timeline-event, .timeline-ghost-event) {
  container-type: inline-size;
  padding: 5px;
  gap: 2px;
}
:is(.timeline-event, .timeline-ghost-event) strong {
  font-size: 13px;
  font-weight: 600;
  line-height: 16px;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: var(--event-title-lines);
  max-height: calc(var(--event-title-lines) * 16px);
  max-width: 100%;
  flex-shrink: 0;
  overflow: hidden;
}
:is(.timeline-event, .timeline-ghost-event) .card-detail {
  font-size: 11px;
  line-height: 14px;
  max-width: 100%;
  min-height: 0;
  overflow: hidden;
  flex-shrink: 1;
}
:is(.timeline-event, .timeline-ghost-event) :is(.card-time, .card-location) {
  display: block;
  font-size: inherit;
  line-height: inherit;
  overflow: hidden;
}
:is(.timeline-event, .timeline-ghost-event) .card-time {
  white-space: nowrap;
  text-overflow: ellipsis;
}
:is(.timeline-event, .timeline-ghost-event) .card-location {
  overflow-wrap: anywhere;
}
:is(.timeline-event, .timeline-ghost-event).compact-card {
  padding-block: 0;
}
:is(.timeline-event, .timeline-ghost-event).compact-card strong {
  display: block;
  font-size: 10px;
  line-height: 12px;
  max-height: 12px;
  white-space: nowrap;
  text-overflow: ellipsis;
  max-width: 100%;
}
@container (max-width: 46px) {
  :is(.timeline-event, .timeline-ghost-event) strong {
    font-size: 11px;
  }
}
@container (max-width: 60px) {
  :is(.timeline-event, .timeline-ghost-event) .card-detail {
    display: none;
  }
}
</style>

<style scoped>
.capturing-week :deep(.timeline-resize),
.capturing-week :deep(.timeline-drop),
.capturing-week :deep(.creation-preview) {
  visibility: hidden;
}
.capturing-week :deep(.timeline-event.selected) {
  outline: none;
  box-shadow: none;
}
.capturing-week :deep(.timeline-header button.selected) {
  background: transparent;
  box-shadow: none;
}
</style>

<style scoped>
.timeline-selection:has(strong) {
  background: color-mix(in srgb, var(--selected-event-color) 12%, var(--bg));
  border: 1px solid color-mix(in srgb, var(--selected-event-color) 55%, var(--border));
}
</style>

<style scoped>
.selection-heading,
.selection-edge,
.selection-moves,
.section-time-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.selection-heading strong {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.selection-edge time {
  flex: 1;
  font-variant-numeric: tabular-nums;
}
.selection-edge > span {
  color: var(--muted);
}
.selection-edge button,
.selection-moves button {
  padding: 5px 7px;
  min-height: 27px;
}
.section-time-actions {
  flex-wrap: wrap;
}
.section-time-actions strong {
  flex: 1;
}
.reference-date {
  padding-top: 12px;
}
</style>

<style scoped>
/* Match ScheduleWorkspace and ScheduleWeekMetrics: a quiet inspector and one
   bounded week canvas with separate time and teaching-period columns. */
.schedule-workspace {
  --schedule-label-width: 112px;
  --schedule-time-width: 54px;
  --schedule-grid-line: color-mix(in srgb, var(--text) 8%, transparent);
}
.schedule-workspace .schedule-options {
  background: var(--bg);
}
.schedule-options-heading {
  flex: none;
  padding-bottom: 10px;
  background: var(--bg);
}
.schedule-workspace .schedule-options .workspace-header {
  min-height: 52px;
  padding: 12px 16px 8px;
  gap: 8px;
}
.schedule-workspace .schedule-options .workspace-header .toolbar-controls {
  position: static;
  margin-left: auto;
  gap: 0;
}
.schedule-workspace .schedule-options .workspace-header .toolbar-controls > button {
  width: 25px;
  min-width: 25px;
  height: 28px;
  border-radius: 6px;
}
.schedule-options .workspace-header button:hover {
  background: var(--selection);
}
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.schedule-workspace .schedule-view-switch {
  width: max-content;
  margin: 3px auto 6px;
  border: 0;
  border-radius: 8px;
  background: color-mix(in srgb, var(--text) 7%, var(--bg));
  padding: 0;
}
.schedule-workspace .schedule-view-switch button {
  min-width: 38px;
  min-height: 27px;
  border-radius: 7px;
  font-size: 13px;
}
.schedule-workspace .schedule-view-switch button.active {
  background: var(--accent-control) !important;
  color: white;
  box-shadow: none;
}
.schedule-options-scroll {
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
.schedule-workspace .schedule-options .schedule-filters {
  padding: 6px 16px 12px;
  gap: 9px;
}
.schedule-filters :is(select, input:not([type='checkbox'])) {
  background-color: var(--bg);
  min-height: 29px;
  font-size: 12px;
}
.schedule-filters input:not([type='checkbox']) {
  min-height: 27px;
  padding: 5px 9px;
  background: var(--surface);
  border-color: transparent;
}
.schedule-kind-toggles {
  padding-top: 2px;
}
.schedule-adjustments {
  display: grid;
  gap: 10px;
  padding: 14px 16px;
}
.schedule-switch {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
}
.schedule-switch input {
  appearance: none;
  width: 36px;
  height: 20px;
  min-height: 20px;
  padding: 2px;
  border: 0;
  border-radius: 12px;
  background: color-mix(in srgb, var(--text) 13%, var(--bg));
  cursor: pointer;
  flex: none;
}
.schedule-switch input::before {
  content: '';
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: white;
  box-shadow: 0 1px 3px #0002;
}
.schedule-switch input:checked {
  background: var(--accent);
}
.schedule-switch input:checked::before {
  transform: translateX(16px);
}
.schedule-switch input:disabled {
  opacity: 0.45;
  cursor: default;
}
.schedule-workspace .schedule-options .timeline-selection {
  margin: 0 16px 12px;
  padding: 12px;
  border-radius: 8px;
}
.schedule-workspace .schedule-options .undo-timetable {
  display: flex;
  width: calc(100% - 32px);
  margin: 0 16px 8px;
  padding: 4px 0;
  justify-content: flex-start;
  min-height: 26px;
  border: 0;
  background: transparent;
  color: var(--accent);
}
.schedule-workspace .schedule-options .selected-day-plans {
  margin: 8px 16px 0;
  padding: 16px 0;
  gap: 14px;
}
.selected-day-plans > strong {
  font-size: 12px;
  font-weight: 600;
}
.selected-day-plans > h3 {
  border-top: 1px solid var(--border);
  padding-top: 16px;
  margin-top: 3px;
  font-size: 11px;
  color: var(--muted);
}
.selected-day-plans :deep(.schedule-event-row) {
  border: 0;
  border-radius: 0;
  background: transparent;
}
.selected-day-plans :deep(.schedule-event-content) {
  padding: 3px 0;
  gap: 10px;
  align-items: flex-start;
}
.selected-day-plans :deep(.event-color:empty) {
  width: 10px;
  height: 10px;
  min-height: 10px;
  margin-top: 4px;
  border-radius: 50%;
}
.selected-day-plans :deep(.event-description) {
  gap: 4px;
}
.selected-day-plans :deep(.event-description strong),
.selected-day-plans .loose-plan strong {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  font-size: 12px;
  line-height: 1.4;
  font-weight: 500;
}
.selected-day-plans .loose-plan {
  border: 0;
  padding: 3px 0;
  border-radius: 0;
  background: transparent;
}
.selected-day-plans .loose-plan small {
  font-size: 10px;
}
.schedule-workspace .schedule-options .schedule-create {
  padding: 10px 16px;
  background: var(--bg);
}
.schedule-workspace .schedule-datebar {
  background: var(--bg);
  color: var(--accent);
  gap: 7px;
}
.schedule-date-title {
  font-variant-numeric: tabular-nums;
  flex-shrink: 1;
}
.academic-week-label {
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 7px;
  color: var(--text);
}
.schedule-workspace .academic-week-label .week-input {
  width: 32px;
  min-height: 24px;
  padding: 2px 0;
  border: 0;
  background: transparent;
  font-size: 12px;
}
.schedule-workspace .timetable-scroll.timeline-canvas {
  padding: 8px 10px;
  container-type: inline-size;
}
.schedule-workspace .timeline-header {
  grid-template-columns: var(--schedule-label-width) repeat(7, minmax(0, 1fr));
  height: 44px;
  background: var(--bg);
  border: 0;
}
.timeline-header > button {
  padding: 5px 2px;
  gap: 4px;
  border: 0;
  font-size: 13px;
}
.timeline-header > button > span {
  font-size: 11px;
}
.weekday-date {
  display: flex;
  align-items: center;
  gap: 4px;
}
.weekday-marker {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #30b9cd;
}
.weekday-marker.deadline {
  background: #f34b54;
}
.timeline-header > button.selected {
  background: color-mix(in srgb, var(--text) 10%, var(--bg));
  color: var(--text);
}
.timeline-label {
  display: grid;
  grid-template-columns: var(--schedule-time-width) 1fr;
  align-items: stretch;
  padding: 0;
}
.timeline-label span {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
}
.timeline-label span:first-child {
  border-right: 1px solid var(--schedule-grid-line);
}
.timeline-axis {
  width: var(--schedule-label-width);
  background: var(--bg);
  font-variant-numeric: tabular-nums;
}
.timeline-axis::after {
  content: '';
  position: absolute;
  left: var(--schedule-time-width);
  top: 0;
  bottom: 0;
  border-right: 1px solid var(--schedule-grid-line);
  pointer-events: none;
}
.axis-time {
  left: 0;
  width: var(--schedule-time-width);
  text-align: center;
  background: var(--bg);
  font-size: 11px;
  z-index: 1;
}
.axis-section,
.axis-break {
  right: 0;
  width: calc(var(--schedule-label-width) - var(--schedule-time-width));
  border-top: 1px solid var(--schedule-grid-line);
  background: color-mix(in srgb, var(--text) 2%, var(--bg));
  font-size: 12px;
}
.axis-break {
  font-size: 11px;
}
:is(.timeline-day, .timeline-ghost-day),
.timeline-rule {
  border-color: var(--schedule-grid-line);
}
:is(.timeline-day, .timeline-ghost-day).selected {
  background: color-mix(in srgb, var(--text) 7%, var(--bg));
}
.timeline-rest-band {
  position: absolute;
  inset-inline: 0;
  pointer-events: none;
  background: color-mix(in srgb, var(--text) 2%, transparent);
}
:is(.timeline-event, .timeline-ghost-event) {
  border-radius: 0;
  background: color-mix(in srgb, var(--event-color) 14%, var(--bg));
  box-shadow: inset 0 0 0 0.5px color-mix(in srgb, var(--event-color) 28%, transparent);
}
:is(.timeline-event, .timeline-ghost-event)[data-kind='plan'] {
  border-radius: 6px;
}
.capturing-week :is(.timeline-day, .timeline-ghost-day).selected {
  background: transparent;
}
@container (max-width: 620px) {
  .week-viewport {
    --schedule-label-width: 100px;
    --schedule-time-width: 48px;
  }
}
@media (max-width: 1150px) {
  .schedule-workspace .schedule-datebar {
    gap: 4px;
    padding-inline: 8px;
  }
  .schedule-workspace .schedule-datebar input:is([type='date'], [type='month']) {
    width: 112px;
  }
  .schedule-options .workspace-header h1 {
    font-size: 17px;
  }
}
</style>

<style scoped>
.schedule-plan-list :deep(.modal-body) {
  padding: 0;
  overflow: hidden;
}

.schedule-workspace .academic-week-select {
  width: 100px;
  min-width: 84px;
  flex: none;
  font-size: 12px;
  min-height: 28px;
  background-color: var(--bg);
}
.schedule-workspace .schedule-datebar .schedule-create {
  display: flex;
  flex: none;
  gap: 0;
  margin: 0;
  padding: 0;
  border: 0;
  position: static;
  background: transparent;
}
.schedule-workspace .schedule-datebar .schedule-create button {
  width: auto;
  min-height: 28px;
  padding: 4px 8px;
  border-radius: 6px;
  color: var(--accent);
  background: var(--surface);
}
.schedule-workspace .schedule-datebar .create-options > button {
  width: 22px;
  min-width: 22px;
  padding: 2px;
}
.schedule-datebar .create-menu {
  position: fixed;
  bottom: auto;
  right: auto;
  width: 180px;
}
.schedule-datebar .create-menu button {
  width: 100%;
  justify-content: flex-start;
}
.weekday-heading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;
  position: relative;
}
.weekday-heading button,
.weekday-heading button:hover:not(:disabled),
.weekday-heading button:active:not(:disabled) {
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: inherit;
  box-shadow: none;
  gap: 4px;
  transform: none;
}
.weekday-heading:not(.selected):not(.today):has(> button:not(:disabled)):hover,
.weekday-heading:not(.selected):not(.today):has(button:focus-visible) {
  background: color-mix(in srgb, var(--text) 7%, var(--bg));
}
.weekday-heading > button {
  font-size: 13px;
  width: 100%;
}
.weekday-heading .weekday-date {
  gap: 2px;
  font-size: 11px;
  color: var(--muted);
}
.weekday-heading.selected {
  background: color-mix(in srgb, var(--text) 12%, var(--bg));
}
.weekday-heading.today {
  background: var(--accent-control);
  color: white;
}
.weekday-heading.today .weekday-date {
  color: #ffffffe6;
}
.today-dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: white;
}
.weekday-marker-button {
  width: 12px;
  height: 14px;
}
.weekday-marker-button i {
  display: block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #30b9cd;
  box-shadow: inset 0 0 0 0.5px #ffffffb3;
}
.weekday-marker-button.deadline i {
  background: #f34b54;
}
:is(.timeline-event, .timeline-ghost-event, .timeline-drag-preview).completed strong {
  text-decoration: line-through;
}
.timeline-drag-preview {
  position: absolute;
  pointer-events: none;
  z-index: 10;
  transform: translateY(-3px) scale(1.025);
  transform-origin: center;
  box-shadow: 0 5px 12px #0003;
  border-left: 3px solid var(--event-color);
  border-radius: 5px;
  padding: 5px;
  overflow: hidden;
  background: color-mix(in srgb, var(--event-color) 15%, var(--bg));
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.timeline-drag-preview strong {
  font-size: 13px;
  font-weight: 600;
  line-height: 16px;
  overflow-wrap: anywhere;
}
.timeline-drag-preview small {
  font-size: 11px;
  color: var(--muted);
}
.timeline-drop {
  transition:
    top 0.12s ease-out,
    left 0.12s ease-out,
    height 0.12s ease-out;
}
.schedule-mode-enter-active,
.schedule-mode-leave-active {
  transition:
    opacity 0.11s ease-in-out,
    transform 0.11s ease-in-out;
}
.schedule-mode-enter-from {
  opacity: 0;
  transform: translateY(6px);
}
.schedule-mode-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
.capturing-week .weekday-heading.selected:not(.today) {
  background: transparent;
}
@media (max-width: 1150px) {
  .schedule-create .create-label {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .schedule-mode-enter-active,
  .schedule-mode-leave-active,
  .timeline-drop {
    transition: none;
  }
  .schedule-mode-enter-from,
  .schedule-mode-leave-to {
    transform: none;
  }
  .timeline-drag-preview {
    transform: none;
    box-shadow: none;
  }
}
</style>
