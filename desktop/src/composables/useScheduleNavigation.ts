import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { ScheduleGesture, weekDragTranslation } from '../../shared/schedule-navigation';
import { ScrollContactTracker, type NativeScrollSample } from '../../shared/scroll-contact';
import { useWeekMotion } from './useWeekMotion';
import type { WeekTimeline } from './useWeekTimeline';
import type { WeekPointer } from './useWeekPointer';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';
import type { ScheduleCalendar } from './useScheduleCalendar';

export function useScheduleNavigation(
  {
    scheduleMode,
    undatedWeek,
    term,
    week,
    filters,
    applyDateShift,
    clearSelection,
  }: ScheduleCalendar,
  { grid, eventMotion }: WeekTimeline,
  { drag, creation, clearDrag }: WeekPointer,
) {
  const store = useLibrary();
  const ui = useWorkspaceUI();
  const api = window.teachshelf;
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
    if (scheduleMode.value === 'week')
      void weekMotion.navigate(offset, () => applyDateShift(offset));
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
    if (!current || current.axis !== 'x' || gestureConsumed || scheduleMode.value !== 'week')
      return;
    const offset = current.destination(weekStrip.value?.clientWidth ?? 800, gestureBase);
    const outsideTerm =
      undatedWeek.value &&
      ((offset < 0 && week.value <= 1) ||
        (offset > 0 && week.value >= (term.value?.weekCount ?? 1)));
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
    const surface = target.closest<HTMLElement>(
      '.timetable-scroll,.schedule-day-view,.month-board',
    );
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
      ui.setScheduleMode(modes[next]);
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
  function cancelKey(event: KeyboardEvent) {
    if (
      event.target instanceof Element &&
      event.target.closest('.plugin-workbench') &&
      !event.target.closest('.schedule-workspace')
    )
      return;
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
  onMounted(() => {
    releaseScrollPhase = api.onScrollPhase(scrollPhase);
    releaseScrollContact = api.onScrollContact(scrollContact);
    window.addEventListener('keydown', cancelKey);
    window.addEventListener('blur', lostFocus);
  });
  onUnmounted(() => {
    releaseScrollPhase?.();
    releaseScrollContact?.();
    contactTracker.reset();
    cancelGesture();
    window.removeEventListener('keydown', cancelKey);
    window.removeEventListener('blur', lostFocus);
  });
  return { weekStrip, capturingWeek, shiftDate, copyWeek, scheduleWheel };
}

export type ScheduleNavigation = ReturnType<typeof useScheduleNavigation>;
