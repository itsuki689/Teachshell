import { nextTick, type Ref } from 'vue';
import { addPlanDays } from '../../shared/plans';
import { shanghaiDayKey, timetableWeek } from '../../shared/timetable';
import {
  resizedRange,
  shiftedRange,
  validMinuteRange,
  type MinuteRange,
} from '../../shared/schedule-drag';
import type { WorkspaceGuard } from '../../shared/api';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';
import type { ScheduleCalendar } from './useScheduleCalendar';
import type { WeekTimeline, TimelineEvent } from './useWeekTimeline';

export function useWeekTimeEditing(
  { term, selectedDay, selectedEventID, scheduleMode }: ScheduleCalendar,
  { grid, chosen, eventMotion }: WeekTimeline,
  fixedEditing: Ref<boolean>,
  isDragging: () => boolean,
) {
  const store = useLibrary();
  const ui = useWorkspaceUI();
  const api = window.teachshelf;
  async function applyEventTime(
    item: TimelineEvent,
    date: number,
    range: MinuteRange,
    expected: WorkspaceGuard,
    termID: string | undefined,
    settleDuration = 340,
    capturedSettle?: ReturnType<typeof eventMotion.capture>,
  ) {
    const rebound = () => capturedSettle?.(280);
    if (store.busy || item.clipped || (item.fixed && !fixedEditing.value)) return rebound();
    if (!store.isCurrentGuard(expected) || term.value?.id !== termID) {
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
    if (
      editingKeyContext(event) ||
      item.clipped ||
      isDragging() ||
      (item.fixed && !fixedEditing.value)
    )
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
    const expected = store.workspaceGuard();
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
    if (store.busy || item.clipped || isDragging() || (item.fixed && !fixedEditing.value))
      return false;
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
      expected = store.workspaceGuard();
    if (!item || !expected || !canNudge(item, minutes, days, edge)) return;
    const range = edge
      ? resizedRange(item.range, edge, item.range[edge] + minutes, 1)
      : shiftedRange(item.range, minutes);
    if (range)
      await applyEventTime(item, addPlanDays(item.date, days), range, expected, term.value?.id);
  }
  return { applyEventTime, canNudge, nudgeChosen, timeKey };
}
