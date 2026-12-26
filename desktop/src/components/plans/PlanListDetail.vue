<script setup lang="ts">
import { computed, toRaw } from 'vue';
import { CalendarDays } from 'lucide-vue-next';
import type { StudyTask } from '../../../shared/model';
import { readPlan } from '../../../shared/plans';
import { planIsOverdue } from '../../../shared/schedule-presentation';
import { useLibrary, type PlanOrigin } from '../../stores/library';
import PlanMaterials from '../PlanMaterials.vue';
import { label, repeatLabel } from './plan-list';

const props = defineProps<{
  task?: StudyTask;
  count: number;
  origin: PlanOrigin;
  clockNow: number;
}>();
const emit = defineEmits<{ edit: [task: StudyTask] }>();
const store = useLibrary();
const course = computed(() => store.state.courses.find((c) => c.id === props.task?.courseID));
const plan = computed(() => (props.task ? readPlan(toRaw(props.task)) : undefined));
</script>
<template>
  <aside
    class="plan-detail"
    aria-label="计划详情"
    :style="
      task
        ? { '--plan-color': String(task.colorHex ?? course?.colorHex ?? store.state.accentColor) }
        : undefined
    "
  >
    <template v-if="task">
      <h2>{{ task.title }}</h2>
      <p class="muted">
        {{ task.kind }} ·
        {{ plan?.origin === 'fixed' ? '固定计划' : '活动计划' }}
      </p>
      <PlanMaterials :key="task.id" :ids="task.materialIDs" :origin="origin" />
      <dl>
        <dt>执行时间</dt>
        <dd>
          {{ task.hasExecutionTime === false ? '未安排' : label(task.startsAt) }}
        </dd>
        <template v-if="plan?.hasExecutionTime && task.endsAt != null"
          ><dt>结束时间</dt>
          <dd>{{ label(task.endsAt) }}</dd></template
        >
        <template v-if="task.repeatRule"
          ><dt>重复</dt>
          <dd>{{ repeatLabel(task) }}</dd></template
        >
        <dt>截止时间</dt>
        <dd :class="{ overdue: planIsOverdue(toRaw(task), clockNow) }">
          {{ task.deadline == null ? '无截止时间' : label(task.deadline) }}
        </dd>
        <dt>所属课程</dt>
        <dd>
          {{ course?.name || '无' }}
        </dd>
        <dt>地点</dt>
        <dd>{{ task.location || '未设置' }}</dd>
      </dl>
      <p class="wrap">{{ task.content }}</p>
      <button @click="emit('edit', task)">编辑所选计划</button>
    </template>
    <div v-else class="empty-state compact">
      <CalendarDays :size="32" />
      <h3>{{ count > 1 ? `已选择 ${count} 项计划` : '选择一个计划' }}</h3>
      <p>
        {{ count > 1 ? '可批量删除，选择单项查看详情。' : '查看时间、课程与计划详情。' }}
      </p>
    </div>
  </aside>
</template>
<style scoped>
.plan-detail:has(h2) {
  background: color-mix(in srgb, var(--plan-color) 8%, var(--bg));
}
.plan-detail:has(h2) > .muted {
  border-left: 3px solid var(--plan-color);
  padding-left: 8px;
}
.overdue {
  color: #d94a4a;
}
</style>
