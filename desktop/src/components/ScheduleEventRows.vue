<script setup lang="ts">
import { CalendarDays, CheckCircle2, Circle, Flag, MapPin, XCircle } from 'lucide-vue-next';
import type { ScheduleEvent } from '../../shared/schedule';
defineProps<{ events: ScheduleEvent[]; compact?: boolean; month?: boolean; busy?: boolean }>();
const emit = defineEmits<{
  open: [event: ScheduleEvent];
  status: [event: ScheduleEvent, action: 'complete' | 'reopen' | 'cancel'];
}>();
</script>
<template>
  <div
    v-for="event in events"
    :key="event.id"
    class="schedule-event-row"
    :class="{
      compact,
      completed: event.completed,
      course: !event.plan,
      'plan-row': !compact && event.plan,
    }"
    :style="{ '--event-color': event.color }"
  >
    <button
      v-if="event.plan && event.plan.task.completionRequired !== false"
      class="icon-button event-completion"
      :aria-label="
        (event.plan.task.kind === '作业'
          ? event.completed
            ? '撤销提交 '
            : '标记已提交 '
          : compact
            ? event.completed
              ? '恢复此项 '
              : '完成此项 '
            : event.completed
              ? '恢复待完成 '
              : '完成计划 ') + event.title
      "
      :title="
        event.plan.task.kind === '作业'
          ? event.completed
            ? '撤销提交'
            : '标记已提交'
          : event.completed
            ? '恢复待完成'
            : '完成计划'
      "
      :disabled="busy"
      @click="emit('status', event, event.completed ? 'reopen' : 'complete')"
    >
      <CheckCircle2 v-if="event.completed" :size="compact ? 16 : 20" /><Circle
        v-else
        :size="compact ? 16 : 20"
      />
    </button>
    <button
      class="schedule-event-content"
      :aria-label="
        (compact
          ? month
            ? event.plan
              ? '编辑月历计划 '
              : '查看月历课程 '
            : '查看安排 '
          : event.plan
            ? '编辑计划 '
            : '查看课程 ') + event.title
      "
      @click="emit('open', event)"
    >
      <span v-if="!event.plan || event.plan.task.completionRequired === false" class="event-color"
        ><Flag v-if="event.deadline" :size="compact ? 11 : 16" /><CalendarDays
          v-else-if="event.fixed"
          :size="compact ? 11 : 16"
      /></span>
      <span class="event-description"
        ><strong>{{ event.title }}</strong
        ><small
          >{{ event.time }} ·
          {{ event.deadline ? 'DDL · 固定' : event.fixed ? '固定计划' : '活动计划' }}</small
        >
        <small v-if="event.location" class="event-location"
          ><MapPin :size="12" />{{ event.location }}</small
        >
        <p v-if="!compact && event.plan?.task.content" class="event-notes">
          {{ event.plan.task.content }}
        </p>
        <small v-if="event.completed">{{
          event.plan?.task.kind === '作业' ? '已提交' : '已完成'
        }}</small>
      </span>
    </button>
    <button
      v-if="event.plan && !compact"
      class="icon-button event-cancel"
      :aria-label="'取消计划 ' + event.title"
      title="取消计划"
      :disabled="busy"
      @click="emit('status', event, 'cancel')"
    >
      <XCircle :size="15" />
    </button>
  </div>
</template>
<style scoped>
.schedule-event-row {
  --row-inset: 14px;
  --completion-size: 24px;
  --cancel-size: 41px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  padding: 0;
  gap: 0;
  min-width: 0;
  border: 0;
  border-radius: 10px;
  background: color-mix(in srgb, var(--event-color) 12%, var(--bg));
}
.schedule-event-row.course {
  border-radius: 0;
}
.schedule-event-row > button {
  grid-area: 1 / 1;
}
.schedule-event-content {
  display: flex;
  align-items: flex-start;
  justify-content: flex-start;
  align-self: stretch;
  min-width: 0;
  border: 0;
  border-radius: inherit;
  padding: var(--row-inset);
  gap: 10px;
  text-align: left;
  white-space: normal;
  background: transparent;
}
.event-completion ~ .schedule-event-content {
  padding-inline-start: calc(var(--row-inset) + var(--completion-size) + 8px);
}
.plan-row > .schedule-event-content {
  padding-inline-end: calc(var(--row-inset) + var(--cancel-size));
}
.schedule-event-content:hover:not(:disabled) {
  background: color-mix(in srgb, var(--event-color) 12%, transparent);
}
.schedule-event-content:active:not(:disabled) {
  background: color-mix(in srgb, var(--event-color) 22%, transparent);
  transform: none;
}
.schedule-event-content:focus-visible {
  outline-offset: -2px;
}
.event-description {
  display: grid;
  text-align: left;
  min-width: 0;
  gap: 5px;
}
.event-description strong {
  font-size: 15px;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.event-description small {
  font-size: 11px;
  color: var(--muted);
  line-height: 1.5;
}
.completed strong {
  text-decoration: line-through;
  color: var(--muted);
}
.event-completion,
.event-cancel {
  align-self: start;
  z-index: 1;
  margin-block-start: var(--row-inset);
}
.event-completion {
  justify-self: start;
  margin-inline-start: var(--row-inset);
  width: var(--completion-size);
  min-width: var(--completion-size);
  height: 26px;
  min-height: 26px;
  padding: 1px 3px;
  color: var(--muted);
}
.event-cancel {
  justify-self: end;
  margin-inline-end: var(--row-inset);
  width: var(--cancel-size);
  height: var(--cancel-size);
}
.completed {
  opacity: 0.65;
}
.completed .event-completion {
  color: var(--accent);
}
.event-color {
  width: 20px;
  min-height: 20px;
  flex-shrink: 0;
  color: var(--event-color);
  display: flex;
  justify-content: center;
  align-items: center;
}
.event-color:has(svg) {
  width: 16px;
}
.event-color:empty::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--event-color);
}
.event-location {
  display: flex;
  align-items: center;
  gap: 4px;
}
.event-notes {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--muted);
  line-height: 1.5;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
}
.compact {
  --row-inset: 0px;
  --completion-size: 16px;
  background: transparent;
  border-radius: 0;
}
.compact .schedule-event-content {
  padding-block: 3px;
}
.compact .event-description strong {
  font-size: 12px;
}
.compact .event-description small {
  font-size: 10px;
}
.compact .event-completion {
  padding: 0;
  height: 20px;
  min-height: 20px;
}
.compact .event-color {
  width: 16px;
  min-height: 18px;
}
</style>
