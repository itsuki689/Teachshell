<script setup lang="ts">
import { Minus, Plus, X, ChevronLeft, ChevronRight, ArrowUp, ArrowDown } from 'lucide-vue-next';
import type { ScheduleCalendar } from '../../composables/useScheduleCalendar';
import type { WeekPointer } from '../../composables/useWeekPointer';
import { useLibrary } from '../../stores/library';
import { scheduleClock as clock } from '../../../shared/schedule';
import { shanghaiDayKey, type TimetableOccurrence } from '../../../shared/timetable';
import type { PlanOccurrence } from '../../../shared/plans';
import PlanMaterials from '../PlanMaterials.vue';
const props = defineProps<{ calendar: ScheduleCalendar; pointer: WeekPointer }>();
const emit = defineEmits<{
  editPlan: [plan: PlanOccurrence];
  meeting: [id: string, occurrence: TimetableOccurrence];
  move: [item: TimetableOccurrence];
  restore: [id: string];
}>();
const { chosen, fixedEditing, canNudge, nudgeChosen } = props.pointer;
const { term, clearSelection, selectedDay } = props.calendar;
const store = useLibrary();
const api = window.teachshelf;
async function cancel(item: TimetableOccurrence) {
  const t = term.value,
    expected = store.workspaceGuard();
  if (!t || !expected) return;
  if (
    await store.confirm(
      '取消这次课程？',
      `${item.meeting.title} · ${shanghaiDayKey(item.date)}。仅取消本次，可在下方恢复。`,
      '取消本次',
    )
  ) {
    if (!store.isCurrentGuard(expected)) {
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
    () =>
      api.setTimetableMeetingMonthVisible(
        term.value!.id,
        item.meeting.id,
        visible,
        store.workspaceGuard(),
      ),
    visible ? '该课程时段已加入月历' : '该课程时段已移出月历',
  );
}
</script>

<template>
  <div
    v-if="chosen"
    class="timeline-selection"
    :style="{ '--selected-event-color': chosen.color }"
    aria-label="选中时间安排"
  >
    <div class="selection-heading">
      <strong>{{ chosen.title }}</strong>
      <button class="icon-button" aria-label="取消选中计划" @click="clearSelection">
        <X :size="14" />
      </button>
    </div>
    <span
      >{{ clock(chosen.range.start) }} – {{ clock(chosen.range.end)
      }}<template v-if="chosen.location.trim()"> · {{ chosen.location }}</template></span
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
    <button v-if="chosen.plan" @click="emit('editPlan', chosen.plan)">编辑详情</button>
    <PlanMaterials
      v-if="chosen.plan?.task.materialIDs.length"
      :key="chosen.id"
      :ids="chosen.plan.task.materialIDs"
      :origin="{ kind: 'week', eventID: chosen.id, selectedDay }"
    />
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
      <button @click="emit('meeting', chosen.course.meeting.id, chosen.course)">课程详情</button
      ><button @click="emit('move', chosen.course)" :disabled="!!store.busy">调整本次</button>
      <button @click="cancel(chosen.course)" :disabled="!!store.busy">取消本次</button>
      <button
        v-if="chosen.course.rescheduleID"
        @click="emit('restore', chosen.course.rescheduleID)"
        :disabled="!!store.busy"
      >
        还原调课
      </button>
    </template>
    <span v-if="chosen.clipped" class="small muted">跨天安排请打开详情调整</span>
    <span v-else-if="chosen.fixed && !fixedEditing" class="small muted">固定计划已锁定</span>
  </div>
</template>

<style scoped>
.timeline-selection {
  display: flex;
  align-items: center;
  gap: 15px;
  padding: 10px 22px;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  flex-wrap: wrap;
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
.timeline-selection:has(strong) {
  background: color-mix(in srgb, var(--selected-event-color) 12%, var(--bg));
  border: 1px solid color-mix(in srgb, var(--selected-event-color) 55%, var(--border));
}
.selection-heading,
.selection-edge,
.selection-moves {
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
.schedule-workspace .schedule-options .timeline-selection {
  margin: 0 16px 12px;
  padding: 12px;
  border-radius: 8px;
}
</style>
