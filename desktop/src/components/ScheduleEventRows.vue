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
        (compact
          ? event.completed
            ? '恢复此项 '
            : '完成此项 '
          : event.completed
            ? '恢复待完成 '
            : '完成计划 ') + event.title
      "
      :title="event.completed ? '恢复待完成' : '完成计划'"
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
        <small v-if="event.completed">已完成</small>
      </span>
    </button>
    <div v-if="event.plan" class="schedule-event-actions">
      <button
        v-if="!compact"
        class="icon-button"
        :aria-label="'取消计划 ' + event.title"
        title="取消计划"
        :disabled="busy"
        @click="emit('status', event, 'cancel')"
      >
        <XCircle :size="15" />
      </button>
    </div>
  </div>
</template>
<style scoped>
.schedule-event-row {
  display: flex;
  align-items: center;
  padding: 0;
  gap: 0;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--bg);
}
.schedule-event-content {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  min-width: 0;
  flex: 1;
  border: 0;
  padding: 12px;
  gap: 10px;
  text-align: left;
  white-space: normal;
  background: transparent;
}
.event-color {
  width: 4px;
  min-height: 34px;
  border-radius: 3px;
  flex-shrink: 0;
  color: var(--event-color);
  background: var(--event-color);
}
.event-color:has(svg) {
  width: 16px;
  background: transparent;
  display: flex;
  align-items: center;
}
.event-description {
  display: grid;
  text-align: left;
  min-width: 0;
  gap: 5px;
}
.event-description strong {
  font-size: 13px;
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
.schedule-event-actions {
  display: flex;
  align-items: center;
  padding: 6px;
}
.compact .schedule-event-content {
  padding: 9px;
  gap: 7px;
}
.compact .event-description strong {
  font-size: 12px;
}
</style>

<style scoped>
.schedule-event-row {
  align-items: flex-start;
  border: 0;
  border-radius: 10px;
  padding: 14px;
  background: color-mix(in srgb, var(--event-color) 12%, var(--bg));
}
.schedule-event-row.course {
  border-radius: 0;
}
.schedule-event-content,
.compact .schedule-event-content {
  padding: 0;
  align-items: flex-start;
}
.event-completion {
  flex: none;
  width: 24px;
  min-width: 24px;
  height: 26px;
  min-height: 26px;
  padding: 1px 3px;
  margin-right: 8px;
  border: 0;
  background: transparent;
  color: var(--muted);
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
  background: transparent;
  display: flex;
  justify-content: center;
  align-items: center;
}
.event-color:empty::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--event-color);
}
.event-description strong {
  font-size: 15px;
  font-weight: 500;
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
  padding: 0;
  background: transparent;
  border-radius: 0;
}
.compact .event-description strong {
  font-size: 12px;
}
.compact .event-description small {
  font-size: 10px;
}
.compact .event-completion {
  width: 16px;
  min-width: 16px;
  margin-right: 8px;
  padding: 0;
  height: 20px;
  min-height: 20px;
}
.compact .event-color {
  width: 16px;
  min-height: 18px;
}
</style>
