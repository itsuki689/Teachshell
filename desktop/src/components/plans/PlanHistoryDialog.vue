<script setup lang="ts">
import { computed, toRaw } from 'vue';
import { assignmentLabels, assignmentStatus } from '../../../shared/assignments';
import type { StudyTask, SwiftDate } from '../../../shared/model';
import {
  planAnchor,
  planSnapshot,
  readPlan,
  swiftSeconds,
  type PlanOccurrence,
} from '../../../shared/plans';
import type { PlanOrigin } from '../../stores/library';
import PlanMaterials from '../PlanMaterials.vue';
import Modal from '../Modal.vue';
import { label } from './plan-list';

const props = defineProps<{ task: StudyTask; origin: PlanOrigin }>();
const emit = defineEmits<{
  edit: [task: StudyTask, occurrence: PlanOccurrence];
  status: [task: StudyTask, action: 'restore' | 'resetOccurrence', occurrence: PlanOccurrence];
  close: [];
}>();
const exceptions = computed(() => {
  const plan = readPlan(toRaw(props.task));
  return plan.exceptions
    .map((change) => ({ change, occurrence: exceptionEvent(plan, change.originalDate) }))
    .sort((a, b) => a.occurrence.originalDate - b.occurrence.originalDate);
});
function exceptionEvent(task: StudyTask, original: SwiftDate): PlanOccurrence {
  const effective = planSnapshot(toRaw(task), original),
    isDeadline = !effective.hasExecutionTime;
  return {
    id: task.id + '-' + swiftSeconds(original),
    task: effective,
    originalDate: swiftSeconds(original),
    date: planAnchor(effective),
    endDate: effective.endsAt == null ? undefined : swiftSeconds(effective.endsAt),
    isDeadline,
    isAllDay: isDeadline ? effective.deadlineIsAllDay : effective.isAllDay,
    isFixed: isDeadline || effective.origin === 'fixed',
    origin: isDeadline ? 'fixed' : effective.origin,
  };
}
</script>
<template>
  <Modal title="计划临时变更" @close="emit('close')">
    <div class="form-stack">
      <p class="muted">
        {{ task.title }} · {{ exceptions.length }} 次临时变更。每次变更以原始发生时间定位。
      </p>
      <div
        v-for="entry in exceptions"
        :key="String(entry.change.originalDate)"
        class="exception-card"
      >
        <strong>{{ label(entry.change.originalDate) }}</strong>
        <p>{{ entry.occurrence.task.title }}</p>
        <PlanMaterials :ids="entry.occurrence.task.materialIDs" :origin="origin" />
        <div class="exception-tags">
          <span v-if="entry.change.cancelledAt != null" class="tag">已取消本次</span
          ><span v-if="entry.occurrence.task.kind === '作业'" class="tag">{{
            assignmentLabels[assignmentStatus(entry.occurrence.task)]
          }}</span
          ><span v-else-if="entry.occurrence.task.completedAt != null" class="tag">已完成</span
          ><span v-if="entry.change.details" class="tag">内容或时间已调整</span>
        </div>
        <div class="setting-actions">
          <button @click="emit('edit', task, entry.occurrence)">编辑本次</button>
          <button
            v-if="entry.change.cancelledAt != null"
            @click="emit('status', task, 'restore', entry.occurrence)"
          >
            恢复本次安排
          </button>
          <button @click="emit('status', task, 'resetOccurrence', entry.occurrence)">
            还原本次变更
          </button>
        </div>
      </div>
      <p v-if="!exceptions.length" class="muted">没有临时变更。</p>
    </div>
  </Modal>
</template>

<style scoped>
.exception-card {
  padding: 15px;
  border: 1px solid var(--border);
  border-radius: 8px;
  font-size: 12px;
}
.exception-card > p {
  margin-top: 7px;
  color: var(--muted);
  font-size: 11px;
}
.exception-tags {
  display: flex;
  gap: 6px;
  margin-top: 10px;
}
.exception-card .setting-actions {
  margin-bottom: 0;
}
</style>
