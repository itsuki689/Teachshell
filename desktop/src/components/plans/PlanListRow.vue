<script setup lang="ts">
import { computed, toRaw } from 'vue';
import {
  Archive,
  Check,
  Clock3,
  History,
  Repeat2,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-vue-next';
import { assignmentLabels, assignmentStatus } from '../../../shared/assignments';
import { dateMs, type StudyTask } from '../../../shared/model';
import { planExecutionLabel, planIsOverdue } from '../../../shared/schedule-presentation';
import { useLibrary } from '../../stores/library';
import { label, repeatLabel, type PlanAction } from './plan-list';

const props = defineProps<{
  task: StudyTask;
  selected: boolean;
  matchingException: boolean;
  clockNow: number;
}>();
const emit = defineEmits<{
  select: [id: string, event: MouseEvent, toggle?: boolean];
  edit: [task: StudyTask];
  context: [id: string, x: number, y: number, event: MouseEvent];
  status: [task: StudyTask, action: PlanAction];
  history: [id: string];
}>();
const store = useLibrary();
const course = computed(() => store.state.courses.find((c) => c.id === props.task.courseID));

function selectRow(event: MouseEvent) {
  if (!(event.target as HTMLElement).closest('button,input')) emit('select', props.task.id, event);
}
</script>
<template>
  <div
    class="plan-row"
    :class="{
      completed: task.completedAt != null,
      cancelled: task.cancelledAt != null,
    }"
    :data-plan-id="task.id"
    :aria-selected="selected"
    role="option"
    tabindex="0"
    @click="selectRow"
    @dblclick.self="emit('edit', task)"
    @contextmenu.prevent="emit('context', task.id, $event.clientX, $event.clientY, $event)"
  >
    <div class="plan-selection-cell">
      <input
        class="selection-checkbox"
        type="checkbox"
        :checked="selected"
        :aria-label="'选择计划 ' + task.title"
        @click.stop="emit('select', task.id, $event, true)"
      />
      <button
        class="complete-button"
        :class="{ checked: task.completedAt != null }"
        :aria-label="
          (task.kind === '作业'
            ? task.completedAt != null
              ? '撤销提交 '
              : '标记已提交 '
            : task.completedAt != null
              ? '恢复计划 '
              : '完成计划 ') + task.title
        "
        :title="
          task.kind === '作业' ? (task.completedAt != null ? '撤销提交' : '标记已提交') : undefined
        "
        :disabled="
          task.completionRequired === false || task.cancelledAt != null || task.archivedAt != null
        "
        @click.stop="emit('status', task, task.completedAt != null ? 'reopen' : 'complete')"
      >
        <Check v-if="task.completedAt != null" :size="15" />
      </button>
    </div>
    <div class="plan-summary">
      <button
        class="plan-content"
        :aria-label="'编辑计划 ' + task.title"
        @click="
          $event.metaKey || $event.ctrlKey || $event.shiftKey
            ? emit('select', task.id, $event)
            : emit('edit', task)
        "
      >
        <div class="plan-title">
          <strong>{{ task.title }}</strong
          ><span class="tag">{{ task.kind }}</span
          ><span v-if="task.kind === '作业'" class="tag">{{
            assignmentLabels[assignmentStatus(task)]
          }}</span
          ><span v-if="task.repeatRule" class="repeat-tag"
            ><Repeat2 :size="13" />{{ repeatLabel(task) }}</span
          ><span v-if="task.archivedAt != null" class="tag">已归档</span
          ><span v-if="task.cancelledAt != null" class="tag">已取消</span>
          <span v-if="matchingException" class="tag">匹配单次安排</span>
        </div>
        <p v-if="task.content" class="plan-description">{{ task.content }}</p>
        <div class="plan-meta">
          <span v-if="task.courseID"
            ><span class="inline-dot" :style="{ background: course?.colorHex }" />{{
              course?.name ?? task.courseNameSnapshot
            }}</span
          >
          <span
            ><Clock3 :size="12" />{{ task.deadline ? '截止：' : '执行：'
            }}{{ label(task.deadline ?? task.startsAt) }}</span
          >
          <span v-if="task.location">{{ task.location }}</span>
        </div>
      </button>
      <button
        v-if="task.materialIDs.length"
        class="material-count"
        :aria-label="'查看关联资料 ' + task.title"
        @click="emit('select', task.id, $event)"
      >
        {{ task.materialIDs.length }} 份关联资料
      </button>
    </div>
    <span class="plan-date" :title="label(task.startsAt)">{{
      planExecutionLabel(toRaw(task))
    }}</span>
    <span
      class="plan-date"
      :class="{ overdue: planIsOverdue(toRaw(task), clockNow) }"
      :title="task.deadline == null ? '' : label(task.deadline)"
      >{{
        task.deadline == null
          ? '—'
          : new Date(dateMs(task.deadline)).toLocaleDateString('zh-CN', {
              timeZone: 'Asia/Shanghai',
              month: 'numeric',
              day: 'numeric',
            })
      }}</span
    >
    <div class="plan-actions">
      <button
        v-if="task.exceptions?.length"
        class="icon-button"
        :aria-label="'查看临时变更 ' + task.title"
        title="查看临时变更"
        @click="emit('history', task.id)"
      >
        <History :size="16" /><span class="exception-count">{{
          task.exceptions?.length
        }}</span></button
      ><button
        class="icon-button"
        :aria-label="(task.cancelledAt != null ? '恢复已取消计划 ' : '取消计划 ') + task.title"
        :title="task.cancelledAt != null ? '恢复已取消计划' : '取消计划'"
        @click="emit('status', task, task.cancelledAt != null ? 'restore' : 'cancel')"
      >
        <RotateCcw v-if="task.cancelledAt != null" :size="16" /><XCircle
          v-else
          :size="16"
        /></button
      ><button
        class="icon-button"
        :aria-label="task.archivedAt != null ? '恢复归档计划' : '归档计划'"
        :title="task.archivedAt != null ? '恢复归档计划' : '归档计划'"
        @click="emit('status', task, task.archivedAt != null ? 'unarchive' : 'archive')"
      >
        <Archive :size="16" /></button
      ><button
        class="icon-button danger-text"
        aria-label="删除计划"
        @click="emit('status', task, 'delete')"
      >
        <Trash2 :size="16" />
      </button>
    </div>
  </div>
</template>
<style scoped>
.plan-selection-cell {
  display: flex;
  align-items: center;
  gap: 10px;
}
.plan-selection-cell input {
  flex: none;
  margin: 0;
  width: 16px;
  height: 16px;
  accent-color: var(--accent);
}
.plan-selection-cell .complete-button {
  margin: 0;
}
.plan-list-workspace .plan-actions {
  max-width: none;
  flex-wrap: nowrap;
}
.plan-list-workspace .plan-actions .icon-button {
  position: relative;
  flex: 0 0 28px;
  min-width: 28px;
}
.plan-actions .exception-count {
  position: absolute;
  top: 0;
  right: 0;
  min-width: 11px;
  padding: 1px 2px;
  border-radius: 5px;
  background: var(--surface);
}
.plan-title strong {
  overflow-wrap: anywhere;
}
.plan-summary {
  min-width: 0;
}
.plan-content {
  width: 100%;
}
.material-count {
  color: var(--accent);
  min-height: 24px;
  font-size: 12px;
  padding: 2px 0;
  border: none;
  background: transparent;
}
.plan-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.overdue {
  color: #d94a4a;
}
.plan-date {
  white-space: normal;
  font-variant-numeric: tabular-nums;
}
</style>
