<script setup lang="ts">
import { computed, ref } from 'vue';
import { includesAssignment } from '../../../shared/assignments';
import type { PlanEditScope } from '../../../shared/plans';
import { submissionHint, seriesSubmissionHint } from '../../composables/assignment-submission';
import { useLibrary } from '../../stores/library';
import Modal from '../Modal.vue';
import { label, type PlanAction, type PlanOperation } from './plan-list';

const props = defineProps<{ operation: PlanOperation }>();
const emit = defineEmits<{ close: [] }>();
const store = useLibrary();
const api = window.teachshelf;
const actionNames: Record<PlanAction, string> = {
  complete: '完成计划',
  reopen: '恢复待完成',
  cancel: '取消计划',
  restore: '恢复计划',
  archive: '归档计划',
  unarchive: '恢复归档计划',
  resetOccurrence: '还原本次',
  delete: '删除计划',
};
const actionButtons: Record<PlanAction, string> = {
  complete: '确认完成',
  reopen: '恢复待完成',
  cancel: '确认取消',
  restore: '恢复计划',
  archive: '确认归档',
  unarchive: '恢复归档',
  resetOccurrence: '还原本次变更',
  delete: '删除计划',
};
const scopes = computed<PlanEditScope[]>(() => {
  const op = props.operation;
  if (op.action === 'resetOccurrence') return ['thisOccurrence'];
  if (op.action === 'archive' || op.action === 'unarchive' || !op.task.repeatRule || !op.occurrence)
    return ['all'];
  return op.action === 'complete' || op.action === 'reopen'
    ? ['thisOccurrence', 'all']
    : ['thisOccurrence', 'thisAndFuture', 'all'];
});
const scopeNames: Record<PlanEditScope, string> = {
  all: '整组计划',
  thisOccurrence: '仅本次',
  thisAndFuture: '本次及以后',
};
const operationScope = ref<PlanEditScope>(scopes.value[0]);
const confirmingSubmission = computed(() => {
  const op = props.operation;
  if (op.action !== 'complete') return false;
  return operationScope.value === 'thisOccurrence'
    ? op.occurrence?.task.kind === '作业'
    : includesAssignment(op.task);
});
const archiveHint = computed(() => {
  const op = props.operation;
  if (!['archive', 'unarchive'].includes(op.action) || !includesAssignment(op.task)) return '';
  if (op.action === 'archive')
    return '归档会暂停作业提醒并从作业中心和今日概览中隐藏，提交状态保持不变。';
  if (op.task.completedAt != null)
    return '恢复后保留已有的提交记录。旧版本可能在归档时自动标记完成，请在作业中心核对实际提交情况。';
  return '恢复后保留原作业进度，未提交的作业将按现有提醒设置继续提醒。';
});
async function applyOperation() {
  const op = props.operation;
  const scope = operationScope.value;
  const value = await store.change(
    () =>
      op.action === 'delete'
        ? api.deletePlan(op.task.id, scope, op.occurrence?.originalDate)
        : api.setPlanStatus(op.task.id, op.action, scope, op.occurrence?.originalDate, op.guard),
    actionNames[op.action] + '已完成',
  );
  if (value) emit('close');
}
</script>
<template>
  <Modal :title="actionNames[operation.action]" @close="emit('close')">
    <div class="form-stack">
      <p>{{ operation.occurrence?.task.title ?? operation.task.title }}</p>
      <p class="field-note" v-if="confirmingSubmission">
        {{
          operationScope === 'all' && operation.task.repeatRule
            ? seriesSubmissionHint
            : submissionHint
        }}
      </p>
      <p class="field-note" v-if="archiveHint">{{ archiveHint }}</p>
      <label
        >作用范围<select v-choice v-model="operationScope" aria-label="作用范围">
          <option v-for="scope in scopes" :key="scope" :value="scope">
            {{ operation.task.repeatRule ? scopeNames[scope] : '此计划' }}
          </option>
        </select></label
      >
      <p v-if="operation.occurrence" class="field-note">
        原始发生日：{{ label(operation.occurrence.originalDate) }}（北京时间）
      </p>
      <p class="muted small">
        {{
          operation.action === 'resetOccurrence'
            ? '将清除本次的时间、内容、完成及取消例外，恢复到整组计划的安排。'
            : operationScope === 'thisOccurrence'
              ? '仅影响本次安排及关联的截止项，其他发生项保留。'
              : operationScope === 'thisAndFuture'
                ? '影响本次及以后的安排；此前发生项保留。'
                : '操作将应用到整组计划。课程、资料和实际文件保留。'
        }}
      </p>
      <div class="dialog-actions">
        <span class="spacer" /><button @click="emit('close')">返回</button
        ><button class="primary" :disabled="!!store.busy" @click="applyOperation">
          {{ confirmingSubmission ? '确认已提交' : actionButtons[operation.action] }}
        </button>
      </div>
    </div>
  </Modal>
</template>
