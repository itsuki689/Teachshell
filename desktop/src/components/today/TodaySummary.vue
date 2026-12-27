<script setup lang="ts">
import { ChevronRight, Clock3 } from 'lucide-vue-next';
import type { ScheduleEvent } from '../../../shared/schedule';
import type { todayOverview } from '../../../shared/today';
import type { TodayEntry } from '../../composables/useTodayEvents';

defineProps<{
  focus?: TodayEntry & { label: string };
  overview: ReturnType<typeof todayOverview>;
}>();
const emit = defineEmits<{ open: [event: ScheduleEvent] }>();
</script>

<template>
  <div class="summary">
    <button v-if="focus" class="spotlight" @click="emit('open', focus.event)">
      <span class="eyebrow" :class="{ late: focus.late }"
        ><Clock3 :size="14" />{{ focus.label }} · {{ focus.time }}</span
      >
      <strong>{{ focus.event.title }}</strong>
      <span v-if="focus.details" class="subtitle">{{ focus.details }}</span>
      <ChevronRight :size="18" class="arrow" />
    </button>
    <div v-else class="spotlight">
      <span class="eyebrow"><Clock3 :size="14" />今日安排</span>
      <strong>{{
        overview.agenda.length || overview.due.length ? '今天没有后续安排' : '今天暂无安排'
      }}</strong>
    </div>
    <div class="progress">
      <span>今日计划进度</span>
      <strong v-if="overview.total">已完成 {{ overview.completed }} / {{ overview.total }}</strong>
      <strong v-else>暂无需完成的计划</strong>
      <progress
        v-if="overview.total"
        :value="overview.completed / overview.total"
        max="1"
        aria-label="今日计划进度"
      />
    </div>
  </div>
</template>

<style scoped>
.eyebrow,
.summary {
  display: flex;
  align-items: center;
}
.spotlight > * {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.summary {
  margin-bottom: 24px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--accent) 9%, var(--bg));
  border: 1px solid color-mix(in srgb, var(--accent) 18%, var(--bg));
}
.spotlight {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: stretch;
  min-width: 0;
  flex: 1;
  position: relative;
  text-align: left;
  padding: 19px 46px 19px 20px;
  border: 0;
  border-radius: 13px;
  background: transparent;
  min-height: 106px;
  justify-content: center;
}
.spotlight strong {
  font-size: 19px;
}
.eyebrow {
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: color-mix(in srgb, var(--accent) 70%, var(--text));
}
.arrow {
  position: absolute;
  right: 18px;
  top: calc(50% - 9px);
  color: var(--muted);
}
.progress {
  display: grid;
  gap: 5px;
  min-width: 185px;
  width: 25%;
  padding: 0 22px;
  border-left: 1px solid color-mix(in srgb, var(--accent) 22%, transparent);
}
.progress span,
.subtitle {
  color: color-mix(in srgb, var(--muted) 80%, var(--text));
  font-size: 12px;
}
.progress strong {
  font-size: 14px;
}
progress {
  display: block;
  width: 100%;
  height: 6px;
  appearance: none;
  margin-top: 4px;
}
progress::-webkit-progress-bar {
  background: color-mix(in srgb, var(--accent) 15%, var(--bg));
  border-radius: 6px;
}
progress::-webkit-progress-value {
  background: var(--accent);
  border-radius: 6px;
}

.eyebrow.late {
  color: var(--danger);
}
@container (max-width:610px) {
  .summary {
    align-items: stretch;
    flex-direction: column;
  }
  .progress {
    width: 100%;
    border: 0;
    padding: 0 20px 18px;
  }
}
</style>
