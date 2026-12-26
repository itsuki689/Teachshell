import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { shanghaiDay, shanghaiDayKey } from '../../shared/timetable';
import { shiftScheduleDay } from '../../shared/schedule';
import {
  timelineDrop,
  resizedRange,
  validMinuteRange,
  type MinuteRange,
} from '../../shared/schedule-drag';
import { scheduleTitleLines } from '../../shared/schedule-presentation';
import { quickPlanRange } from '../../shared/schedule-quick-add';
import type { WorkspaceGuard } from '../../shared/api';
import { useWeekTimeEditing } from './useWeekTimeEditing';
import { useWeekDragPaging } from './useWeekDragPaging';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';
import type { ScheduleCalendar } from './useScheduleCalendar';
import type { WeekTimeline, TimelineEvent } from './useWeekTimeline';

interface DragState {
  event: TimelineEvent;
  termID: string | undefined;
  pointerID: number;
  originX: number;
  originY: number;
  grabOffset: number;
  edge: 'move' | 'start' | 'end';
  active: boolean;
  guard: WorkspaceGuard;
  target?: ReturnType<typeof timelineDrop>;
  source: { left: number; top: number; width: number; height: number };
  translation: { x: number; y: number };
}

export function useWeekPointer(
  calendar: ScheduleCalendar,
  projection: WeekTimeline,
  openMeeting: (meetingID: string) => void,
  createRange: (day: string, range: MinuteRange) => void,
) {
  const store = useLibrary();
  const ui = useWorkspaceUI();
  const api = window.teachshelf;
  const {
    selectedEventID,
    selectedDay,
    previewWeekDay,
    displayDay,
    clearSelection,
    undatedWeek,
    term,
    week,
    scheduleMode,
    filters,
  } = calendar;
  const { chosen, eventMotion, grid, scroll, timeline, timelineDays, days, viewportHeight } =
    projection;
  const fixedEditing = ref(false);
  const drag = ref<DragState>();
  let capture: HTMLElement | undefined,
    suppressClickUntil = 0;
  const paging = useWeekDragPaging((direction) => {
    const state = drag.value;
    if (!state?.target || store.busy || !store.isCurrentGuard(state.guard)) return false;
    const next = shiftScheduleDay(displayDay.value, 'week', direction);
    if (next === displayDay.value) return false;
    previewWeekDay.value = next === ui.day ? undefined : next;
    state.target = dragTarget(
      {
        clientX: state.originX + state.translation.x,
        clientY: state.originY + state.translation.y,
      },
      state,
    );
    return !!state.target;
  });
  const { applyEventTime, canNudge, nudgeChosen, timeKey } = useWeekTimeEditing(
    calendar,
    projection,
    fixedEditing,
    () => !!drag.value,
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
      drag.value ||
      creation.value ||
      item.virtualMeetingID ||
      item.clipped ||
      store.busy ||
      (item.fixed && !fixedEditing.value)
    )
      return;
    const currentGuard = store.workspaceGuard();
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
  function dragTarget(
    event: Pick<PointerEvent, 'clientX' | 'clientY'>,
    state: DragState,
    rect = grid.value?.getBoundingClientRect(),
  ) {
    const viewport = scroll.value;
    if (!rect || !viewport) return;
    if (state.edge !== 'move') {
      const initial = timeline.value.y(state.event.range[state.edge]);
      const position = Math.max(
        0,
        Math.min(timeline.value.height - 0.001, initial + event.clientY - state.originY),
      );
      const minute = timeline.value.minute(position, 1);
      const range =
        minute == null ? undefined : resizedRange(state.event.range, state.edge, minute);
      const dayIndex = days.value.findIndex(
        (day) => day.day != null && shanghaiDayKey(day.day) === shanghaiDayKey(state.event.date),
      );
      return range && dayIndex >= 0
        ? { date: shanghaiDay(state.event.date), dayIndex, range }
        : undefined;
    }
    const visible = viewport.getBoundingClientRect();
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
    guard: WorkspaceGuard;
  }>();
  async function toggleQuickPlans(event: Event) {
    const expected = store.workspaceGuard();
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
    guard: WorkspaceGuard;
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
      !filters.value.showsActivities ||
      drag.value ||
      creation.value
    )
      return;
    const expected = store.workspaceGuard(),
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
    if (!state.active && state.edge === 'move' && state.event.plan && grid.value) {
      // The source card unmounts on a week turn. The central grid survives it.
      capture = grid.value;
      capture.setPointerCapture(state.pointerID);
    }
    state.active = true;
    state.translation = { x: event.clientX - state.originX, y: event.clientY - state.originY };
    selectedEventID.value = state.event.id;
    const rect = grid.value?.getBoundingClientRect();
    state.target = dragTarget(event, state, rect);
    paging.track(
      event.clientX,
      state.edge === 'move' && state.event.plan && state.target ? rect : undefined,
    );
    event.preventDefault();
  }
  function clearDrag() {
    resetDragState(true);
  }
  function cancelPointer(event: PointerEvent) {
    if ((drag.value ?? creation.value)?.pointerID === event.pointerId) clearDrag();
  }
  function lostCapture(event: PointerEvent) {
    if (event.target === capture) cancelPointer(event);
  }
  function resetDragState(animate: boolean, keepWeek = false) {
    const settle = animate && drag.value?.active ? capturePointerPosition() : undefined;
    paging.stop();
    if (!keepWeek) previewWeekDay.value = undefined;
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
        store.isCurrentGuard(pending.guard) &&
        validMinuteRange(pending.range)
      ) {
        ui.day = pending.day;
        createRange(pending.day, pending.range);
      }
      if (
        !pending.active &&
        !undatedWeek.value &&
        store.state.allowQuickPlans !== false &&
        store.isCurrentGuard(pending.guard)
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
    resetDragState(false, !!target);
    if (!target) {
      if (settle) await settle(280);
      return;
    }
    try {
      await applyEventTime(
        state.event,
        target.date,
        target.range,
        state.guard,
        state.termID,
        state.edge === 'move' ? 340 : 280,
        settle,
      );
    } finally {
      previewWeekDay.value = undefined;
    }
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
  function clearCanvasSelection(event: PointerEvent) {
    if (
      event.button === 0 &&
      !(event.target as HTMLElement).closest('.timeline-event,.timeline-resize,.weekday-heading')
    )
      clearSelection();
  }
  async function undoTimetable() {
    const expected = store.workspaceGuard();
    if (expected) {
      const settle = eventMotion.capture();
      if (await store.change(() => api.undoTimetableChange(expected), '已撤销上次课表修改'))
        await settle();
    }
  }
  watch(
    () => ui.day,
    () => {
      clearDrag();
      clearSelection();
    },
    { flush: 'sync' },
  );
  watch(
    [
      () => store.snapshot?.root,
      () => term.value?.id,
      () => filters.value.showsActivities,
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
  function pointerUp(event: PointerEvent) {
    endPointer(event).catch((error) => {
      store.error = error instanceof Error ? error.message : String(error);
    });
  }
  onMounted(() => {
    window.addEventListener('pointermove', movePointer);
    window.addEventListener('pointerup', pointerUp);
    window.addEventListener('pointercancel', cancelPointer);
  });
  onUnmounted(() => {
    clearDrag();
    window.removeEventListener('pointermove', movePointer);
    window.removeEventListener('pointerup', pointerUp);
    window.removeEventListener('pointercancel', cancelPointer);
  });
  return {
    fixedEditing,
    drag,
    pagingEdge: paging.edge,
    creation,
    chosen,
    targetConflicts,
    quickPlan,
    toggleQuickPlans,
    undoTimetable,
    clearDrag,
    lostCapture,
    clearCanvasSelection,
    startCreation,
    startDrag,
    chooseEvent,
    eventStyle,
    resizeStyle,
    canNudge,
    nudgeChosen,
    timeKey,
  };
}

export type WeekPointer = ReturnType<typeof useWeekPointer>;
