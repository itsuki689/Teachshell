<script setup lang="ts">
import { computed } from 'vue';
import { planClock } from '../../../shared/plan-editor';

defineProps<{ label: '开始' | '结束' | '截止' }>();
const value = defineModel<string>({ required: true });
const day = computed({
  get: () => value.value.slice(0, value.value.indexOf('T')),
  set: (date: string) => (value.value = date + value.value.slice(value.value.indexOf('T'))),
});
const time = computed({
  get: () => value.value.slice(value.value.indexOf('T') + 1),
  set: (clock: string) => (value.value = day.value + 'T' + clock),
});
</script>

<template>
  <div class="plan-date-time">
    <label>{{ label }}日期<input type="date" v-model="day" required /></label>
    <label
      >{{ label }}时间<input
        type="text"
        v-model="time"
        placeholder="时:分"
        title="北京时间，24 小时制，例如 13:30"
        maxlength="5"
        autocomplete="off"
        required
        @blur="time = planClock(time) ?? time"
    /></label>
  </div>
</template>

<style scoped>
.plan-date-time {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 92px;
  gap: 10px;
  flex: 1;
  min-width: 0;
}
.plan-date-time input {
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
</style>
