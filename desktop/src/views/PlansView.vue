<script setup lang="ts">
const api = window.teachshelf;
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, toRaw, watch } from 'vue';
import { planExecutionLabel, planIsOverdue } from '../../shared/schedule-presentation';
const props = defineProps<{ embedded?: boolean; panel?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const clockNow = ref(Date.now());
let clockTimer: ReturnType<typeof setInterval>;
onMounted(() => {
  clockTimer = setInterval(() => {
    clockNow.value = Date.now();
  }, 60000);
});
onUnmounted(() => clearInterval(clockTimer));
import {
  Archive,
  CalendarDays,
  Check,
  Clock3,
  History,
  List,
  Plus,
  Repeat2,
  RotateCcw,
  Search,
  Trash2,
  Undo2,
  XCircle,
} from 'lucide-vue-next';
import type { WorkspaceGuard } from '../../shared/api';
import { assignmentLabels, assignmentStatus, includesAssignment } from '../../shared/assignments';
import {
  confirmSubmission,
  submissionHint,
  seriesSubmissionHint,
} from '../composables/assignment-submission';
import { dateMs } from '../../shared/model';
import type { AssignmentProgress, StudyTask, SwiftDate } from '../../shared/model';
import { planAnchor, planSnapshot, readPlan, swiftSeconds } from '../../shared/plans';
import type { PlanEditScope, PlanOccurrence, PlanStatus } from '../../shared/plans';
import { useLibrary, type PlanOrigin } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';
import TaskEditor from '../components/TaskEditor.vue';
import Modal from '../components/Modal.vue';
import PlanActions from '../components/PlanActions.vue';
import PlanMaterials from '../components/PlanMaterials.vue';
import PluginSelectionActions from '../components/PluginSelectionActions.vue';
import { matchesPlanStatus, planVariants } from '../composables/plan-filter';
import type { PlanFilter } from '../composables/plan-filter';
const store = useLibrary(),
  restored =
    store.planOrigin?.kind === 'list' && store.planOrigin.embedded === !!props.embedded
      ? store.planOrigin
      : undefined,
  filter = ref<PlanFilter>(restored?.filter ?? (store.route === 'pending' ? 'pending' : 'active')),
  query = ref(restored?.query ?? ''),
  courseID = ref(
    restored && store.state.courses.some((c) => c.id === restored.courseID)
      ? restored.courseID
      : '',
  );
if (restored) store.planOrigin = undefined;
const ui = useWorkspaceUI();
const editing = ref<{ task?: StudyTask; occurrence?: PlanOccurrence } | null>(null),
  historyID = ref<string | null>(restored?.historyID ?? null);
type Action = Exclude<PlanStatus, AssignmentProgress> | 'delete';
interface Row {
  key: string;
  task: StudyTask;
  occurrence?: PlanOccurrence;
}
const operation = shallowRef<{
    task: StudyTask;
    occurrence?: PlanOccurrence;
    action: Action;
    guard?: WorkspaceGuard;
  } | null>(null),
  operationScope = ref<PlanEditScope>('all');
const plans = computed(() => store.state.tasks);
const selectedKey = ref('');
const selection = ref<string[]>([]),
  anchor = ref('');
const context = ref<{ x: number; y: number } | null>(null);
const origin = computed<PlanOrigin>(() => ({
  kind: 'list',
  embedded: !!props.embedded,
  query: query.value,
  filter: filter.value,
  courseID: courseID.value,
  selectedKey: selectedKey.value,
  historyID: historyID.value,
}));
const selectedIDs = computed(() =>
  rows.value.filter((row) => selection.value.includes(row.key)).map((row) => row.key),
);
watch(
  () => [store.workspaceID, store.route, filter.value, query.value, courseID.value],
  clearSelection,
);
function clearSelection() {
  selection.value = [];
  selectedKey.value = '';
  anchor.value = '';
  context.value = null;
}
function select(row: Row, event: MouseEvent | KeyboardEvent, toggle = false) {
  const ids = rows.value.map((row) => row.key),
    old = ids.indexOf(anchor.value),
    at = ids.indexOf(row.key);
  if (event.shiftKey && old >= 0)
    selection.value = ids.slice(Math.min(old, at), Math.max(old, at) + 1);
  else if (toggle || event.metaKey || event.ctrlKey) {
    selection.value = selection.value.includes(row.key)
      ? selection.value.filter((id) => id !== row.key)
      : [...selection.value, row.key];
    anchor.value = row.key;
  } else {
    selection.value = [row.key];
    anchor.value = row.key;
  }
  selectedKey.value = selection.value.includes(row.key) ? row.key : (selection.value[0] ?? '');
}
function selectRow(event: MouseEvent, row: Row) {
  if ((event.target as HTMLElement).closest('button,input')) return;
  select(row, event);
}
function showContext(event: MouseEvent, row: Row) {
  if (!selection.value.includes(row.key)) select(row, event);
  context.value = { x: event.clientX, y: event.clientY };
}
async function deleteSelected() {
  context.value = null;
  const ids = [...selectedIDs.value],
    snapshot = store.snapshot;
  if (!ids.length || !snapshot || store.busy) return;
  if (
    !(await store.confirm(
      '删除所选计划？',
      `将删除 ${ids.length} 项计划；重复计划将删除整组。此操作可通过“撤销计划修改”恢复。`,
      '删除所选计划',
    ))
  )
    return;
  const result = await store.change(
    () => api.deleteTasks(ids, { root: snapshot.root, revision: snapshot.revision }),
    '已删除所选计划',
  );
  if (result) {
    clearSelection();
  }
}
async function listKey(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    (event.target as HTMLElement).closest('input,textarea,select,button,[contenteditable=true]')
  )
    return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
    event.preventDefault();
    selection.value = rows.value.map((row) => row.key);
    selectedKey.value = selection.value[0] ?? '';
    anchor.value = selectedKey.value;
    return;
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    void deleteSelected();
    return;
  }
  const row = rows.value.find(
    (row) =>
      row.key ===
      (event.target as HTMLElement).closest<HTMLElement>('[data-plan-id]')?.dataset.planId,
  );
  if (!row) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    edit(row);
    return;
  }
  if (event.key === ' ') {
    event.preventDefault();
    select(row, event, true);
    return;
  }
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault();
    if (!selection.value.includes(row.key)) select(row, event);
    const box = (event.target as HTMLElement).getBoundingClientRect();
    context.value = { x: box.x + 20, y: box.y + 20 };
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const at = rows.value.indexOf(row),
      next =
        rows.value[
          Math.max(0, Math.min(rows.value.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))
        ];
    if (next) {
      const list = event.currentTarget as HTMLElement;
      select(next, event);
      await nextTick();
      list.querySelector<HTMLElement>(`[data-plan-id="${next.key}"]`)?.focus();
    }
  }
}

const selectedRow = computed(() =>
  selection.value.length === 1
    ? rows.value.find((row) => row.key === selectedKey.value)
    : undefined,
);
const listOnly = computed(() => ['unscheduled', 'cancelled', 'archived'].includes(filter.value));
watch(
  () => store.route,
  (route) => {
    filter.value = route === 'pending' ? 'pending' : 'active';
  },
);
function matches(task: StudyTask) {
  return (
    matchesPlanStatus(task, filter.value) &&
    (!courseID.value || task.courseID === courseID.value) &&
    [
      task.title,
      task.content,
      task.kind,
      task.location,
      store.state.courses.find((c) => c.id === task.courseID)?.name,
    ]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase()
      .includes(query.value.toLocaleLowerCase())
  );
}
function hasMatchingException(task: StudyTask) {
  return !matches(task) && planVariants(toRaw(task)).some(matches);
}
const rows = computed<Row[]>(() => {
  const due = (task: StudyTask) =>
    task.deadline != null
      ? dateMs(task.deadline)
      : (task.hasExecutionTime ?? task.deadline == null)
        ? dateMs(task.startsAt)
        : Number.POSITIVE_INFINITY;
  return plans.value
    .filter((task) => planVariants(toRaw(task)).some(matches))
    .sort(
      (a, b) =>
        Number(a.cancelledAt != null) - Number(b.cancelledAt != null) ||
        Number(a.completedAt != null) - Number(b.completedAt != null) ||
        (due(a) === due(b) ? 0 : due(a) - due(b)) ||
        a.title.localeCompare(b.title, 'zh-CN', { numeric: true }),
    )
    .map((task) => ({ key: task.id, task }));
});
if (restored && rows.value.some((row) => row.key === restored.selectedKey)) {
  selectedKey.value = anchor.value = restored.selectedKey;
  selection.value = [restored.selectedKey];
}
watch(
  () => rows.value.map((row) => row.key),
  (ids) => {
    selection.value = selection.value.filter((id) => ids.includes(id));
    if (!ids.includes(selectedKey.value)) selectedKey.value = selection.value[0] ?? '';
    if (!ids.includes(anchor.value)) anchor.value = selectedKey.value;
    context.value = null;
  },
);
const historyPlan = computed(() => {
  const task = store.state.tasks.find((t) => t.id === historyID.value);
  return task ? readPlan(toRaw(task)) : undefined;
});
const exceptions = computed(() => {
  const plan = historyPlan.value;
  return plan
    ? plan.exceptions
        .map((change) => ({ change, occurrence: exceptionEvent(plan, change.originalDate) }))
        .sort((a, b) => a.occurrence.originalDate - b.occurrence.originalDate)
    : [];
});
function label(value: SwiftDate) {
  return new Date(dateMs(value)).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}
function repeatLabel(task: StudyTask) {
  const r = task.repeatRule;
  return r
    ? `每 ${r.interval} ${r.frequency === 'daily' ? '天' : r.frequency === 'weekly' ? '周' : '月'}`
    : '';
}
function base(task: StudyTask) {
  return store.state.tasks.find((t) => t.id === task.id) ?? task;
}
function edit(row: Row) {
  editing.value = { task: base(row.task), occurrence: row.occurrence };
}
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
const actionNames: Record<Action, string> = {
  complete: '完成计划',
  reopen: '恢复待完成',
  cancel: '取消计划',
  restore: '恢复计划',
  archive: '归档计划',
  unarchive: '恢复归档计划',
  resetOccurrence: '还原本次',
  delete: '删除计划',
};
const actionButtons: Record<Action, string> = {
  complete: '确认完成',
  reopen: '恢复待完成',
  cancel: '确认取消',
  restore: '恢复计划',
  archive: '确认归档',
  unarchive: '恢复归档',
  resetOccurrence: '还原本次变更',
  delete: '删除计划',
};
const confirmingSubmission = computed(() => {
  const op = operation.value;
  if (!op || op.action !== 'complete') return false;
  return operationScope.value === 'thisOccurrence'
    ? op.occurrence?.task.kind === '作业'
    : includesAssignment(op.task);
});
const archiveHint = computed(() => {
  const op = operation.value;
  if (!op || !['archive', 'unarchive'].includes(op.action) || !includesAssignment(op.task))
    return '';
  if (op.action === 'archive')
    return '归档会暂停作业提醒并从作业中心和今日概览中隐藏，提交状态保持不变。';
  if (op.task.completedAt != null)
    return '恢复后保留已有的提交记录。旧版本可能在归档时自动标记完成，请在作业中心核对实际提交情况。';
  return '恢复后保留原作业进度，未提交的作业将按现有提醒设置继续提醒。';
});
const scopes = computed<PlanEditScope[]>(() => {
  const op = operation.value;
  if (!op) return ['all'];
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
async function status(row: Row, action: Action) {
  const task = base(row.task);
  const guard = store.workspaceGuard();
  if (!task.repeatRule && ['complete', 'reopen'].includes(action)) {
    if (action === 'complete' && task.kind === '作业' && !(await confirmSubmission(task))) return;
    await store.change(
      () => api.setPlanStatus(task.id, action as PlanStatus, 'all', undefined, guard),
      task.kind === '作业'
        ? action === 'complete'
          ? '已记录提交'
          : '已撤销提交'
        : action === 'complete'
          ? '计划已完成'
          : '计划已恢复为待完成',
    );
    return;
  }
  operation.value = { task, occurrence: row.occurrence, action, guard };
  operationScope.value =
    action === 'resetOccurrence' ||
    (row.occurrence && task.repeatRule && !['archive', 'unarchive'].includes(action))
      ? 'thisOccurrence'
      : 'all';
}
async function applyOperation() {
  const op = operation.value;
  if (!op) return;
  const scope = operationScope.value;
  const value = await store.change(
    () =>
      op.action === 'delete'
        ? api.deletePlan(op.task.id, scope, op.occurrence?.originalDate)
        : api.setPlanStatus(op.task.id, op.action, scope, op.occurrence?.originalDate, op.guard),
    actionNames[op.action] + '已完成',
  );
  if (value) operation.value = null;
}
function editException(occurrence: PlanOccurrence) {
  historyID.value = null;
  editing.value = { task: base(occurrence.task), occurrence };
}
async function undoPlan() {
  const snapshot = store.snapshot;
  if (!snapshot) return;
  await store.change(
    () => api.undoPlanChange({ root: snapshot.root, revision: snapshot.revision }),
    '已撤销上次计划修改',
  );
}
defineExpose({
  create: () => {
    editing.value = {};
  },
});
</script>
<template>
  <section class="workspace plans-workspace plan-list-workspace" :class="{ embedded }">
    <header class="workspace-header">
      <div class="heading-block">
        <div class="heading-line">
          <h1 v-if="!panel">
            {{ store.route === 'pending' ? '待完成计划' : '计划列表' }}
          </h1>
          <span class="subtle-count">{{ rows.length }} 项</span>
        </div>
        <p v-if="!panel">安排学习与作业，按北京时间管理执行与截止时间。</p>
      </div>
      <div class="toolbar-controls">
        <button v-if="store.snapshot?.canUndoPlan" :disabled="!!store.busy" @click="undoPlan">
          <Undo2 :size="16" />撤销计划修改
        </button>
        <div v-if="!embedded && !panel" class="segmented">
          <button class="active" aria-label="计划列表视图" aria-pressed="true">
            <List :size="16" />列表</button
          ><button
            aria-label="计划日程视图"
            :disabled="listOnly"
            :title="listOnly ? '此状态请在列表中查看' : ''"
            @click="ui.openSchedule('agenda')"
          >
            <CalendarDays :size="16" />日程</button
          ><button
            aria-label="计划月历视图"
            :disabled="listOnly"
            :title="listOnly ? '此状态请在列表中查看' : ''"
            @click="ui.openSchedule('month')"
          >
            <CalendarDays :size="16" />月历
          </button>
        </div>
        <button v-if="!embedded && !panel" @click="ui.openSchedule('week')">
          <CalendarDays :size="16" />查看课表</button
        ><button class="primary" @click="editing = {}"><Plus :size="16" />新建计划</button>
      </div>
    </header>
    <div class="filter-bar">
      <label class="search-field"
        ><Search :size="16" /><input
          v-model="query"
          placeholder="搜索计划名称与内容"
          aria-label="搜索计划" /></label
      ><select v-choice v-model="courseID" aria-label="计划课程筛选">
        <option value="">全部课程</option>
        <option v-for="c in store.state.courses" :key="c.id" :value="c.id">
          {{ c.name }}
        </option></select
      ><select v-choice v-model="filter" aria-label="计划状态筛选">
        <option value="active">当前计划</option>
        <option value="unscheduled">待安排</option>
        <option value="pending">未完成</option>
        <option value="completed">已完成</option>
        <option value="cancelled">已取消</option>
        <option value="archived">已归档</option>
        <option value="all">全部计划</option>
      </select>
    </div>
    <div class="plans-list-body">
      <div
        class="plans-scroll"
        role="listbox"
        aria-label="计划列表"
        aria-multiselectable="true"
        tabindex="0"
        @keydown="listKey"
      >
        <div class="plan-columns" aria-hidden="true">
          <span>选择 / 状态</span><span>计划</span><span>执行</span><span>截止</span
          ><span>操作</span>
        </div>
        <div v-if="!rows.length" class="empty-state">
          <CalendarDays :size="43" />
          <h2>还没有符合条件的计划</h2>
          <p>创建任务，关联课程、资料和截止时间。</p>
          <button class="primary" @click="editing = {}">新建计划</button>
        </div>
        <div
          v-for="row in rows"
          :key="row.key"
          class="plan-row"
          :class="{
            completed: row.task.completedAt != null,
            cancelled: row.task.cancelledAt != null,
          }"
          :data-plan-id="row.task.id"
          :aria-selected="selection.includes(row.key)"
          role="option"
          tabindex="0"
          @click="selectRow($event, row)"
          @dblclick.self="edit(row)"
          @contextmenu.prevent="showContext($event, row)"
          :data-original-date="row.occurrence?.originalDate"
        >
          <div class="plan-selection-cell">
            <input
              class="selection-checkbox"
              type="checkbox"
              :checked="selection.includes(row.key)"
              :aria-label="'选择计划 ' + row.task.title"
              @click.stop="select(row, $event, true)"
            />
            <button
              class="complete-button"
              :class="{ checked: row.task.completedAt != null }"
              :aria-label="
                (row.task.kind === '作业'
                  ? row.task.completedAt != null
                    ? '撤销提交 '
                    : '标记已提交 '
                  : row.task.completedAt != null
                    ? '恢复计划 '
                    : '完成计划 ') + row.task.title
              "
              :title="
                row.task.kind === '作业'
                  ? row.task.completedAt != null
                    ? '撤销提交'
                    : '标记已提交'
                  : undefined
              "
              :disabled="
                row.task.completionRequired === false ||
                row.task.cancelledAt != null ||
                row.task.archivedAt != null
              "
              @click.stop="status(row, row.task.completedAt != null ? 'reopen' : 'complete')"
            >
              <Check v-if="row.task.completedAt != null" :size="15" />
            </button>
          </div>
          <div class="plan-summary">
            <button
              class="plan-content"
              :aria-label="'编辑计划 ' + row.task.title"
              @click="
                $event.metaKey || $event.ctrlKey || $event.shiftKey
                  ? select(row, $event)
                  : edit(row)
              "
            >
              <div class="plan-title">
                <strong>{{ row.task.title }}</strong
                ><span class="tag">{{
                  row.occurrence?.isDeadline ? '截止 DDL' : row.task.kind
                }}</span
                ><span v-if="row.task.kind === '作业'" class="tag">{{
                  assignmentLabels[assignmentStatus(row.task)]
                }}</span
                ><span v-if="row.task.repeatRule" class="repeat-tag"
                  ><Repeat2 :size="13" />{{ repeatLabel(row.task) }}</span
                ><span v-if="row.task.archivedAt != null" class="tag">已归档</span
                ><span v-if="row.task.cancelledAt != null" class="tag">已取消</span>
                <span v-if="!row.occurrence && hasMatchingException(row.task)" class="tag"
                  >匹配单次安排</span
                >
              </div>
              <p v-if="row.task.content" class="plan-description">{{ row.task.content }}</p>
              <div class="plan-meta">
                <span v-if="row.task.courseID"
                  ><span
                    class="inline-dot"
                    :style="{
                      background: store.state.courses.find((c) => c.id === row.task.courseID)
                        ?.colorHex,
                    }"
                  />{{
                    store.state.courses.find((c) => c.id === row.task.courseID)?.name ??
                    row.task.courseNameSnapshot
                  }}</span
                ><span
                  ><Clock3 :size="12" />{{
                    row.occurrence
                      ? row.occurrence.isAllDay
                        ? '全天 · '
                        : ''
                      : row.task.deadline
                        ? '截止：'
                        : '执行：'
                  }}{{
                    label(row.occurrence?.date ?? row.task.deadline ?? row.task.startsAt)
                  }}</span
                ><span v-if="row.task.location">{{ row.task.location }}</span>
              </div>
            </button>
            <button
              v-if="row.task.materialIDs.length"
              class="material-count"
              :aria-label="'查看关联资料 ' + row.task.title"
              @click="select(row, $event)"
            >
              {{ row.task.materialIDs.length }} 份关联资料
            </button>
          </div>
          <span class="plan-date" :title="label(row.task.startsAt)">{{
            planExecutionLabel(toRaw(row.task))
          }}</span>
          <span
            class="plan-date"
            :class="{ overdue: planIsOverdue(toRaw(row.task), clockNow) }"
            :title="row.task.deadline == null ? '' : label(row.task.deadline)"
            >{{
              row.task.deadline == null
                ? '—'
                : new Date(dateMs(row.task.deadline)).toLocaleDateString('zh-CN', {
                    timeZone: 'Asia/Shanghai',
                    month: 'numeric',
                    day: 'numeric',
                  })
            }}</span
          >
          <div class="plan-actions">
            <button
              v-if="base(row.task).exceptions?.length"
              class="icon-button"
              :aria-label="'查看临时变更 ' + row.task.title"
              title="查看临时变更"
              @click="historyID = row.task.id"
            >
              <History :size="16" /><span class="exception-count">{{
                base(row.task).exceptions?.length
              }}</span></button
            ><button
              class="icon-button"
              :aria-label="
                (row.task.cancelledAt != null ? '恢复已取消计划 ' : '取消计划 ') + row.task.title
              "
              :title="row.task.cancelledAt != null ? '恢复已取消计划' : '取消计划'"
              @click="status(row, row.task.cancelledAt != null ? 'restore' : 'cancel')"
            >
              <RotateCcw v-if="row.task.cancelledAt != null" :size="16" /><XCircle
                v-else
                :size="16"
              /></button
            ><button
              class="icon-button"
              :aria-label="row.task.archivedAt != null ? '恢复归档计划' : '归档计划'"
              :title="row.task.archivedAt != null ? '恢复归档计划' : '归档计划'"
              @click="status(row, row.task.archivedAt != null ? 'unarchive' : 'archive')"
            >
              <Archive :size="16" /></button
            ><button
              class="icon-button danger-text"
              aria-label="删除计划"
              @click="status(row, 'delete')"
            >
              <Trash2 :size="16" />
            </button>
          </div>
        </div>
      </div>
      <aside
        v-if="!panel || selectedRow"
        class="plan-detail"
        aria-label="计划详情"
        :style="
          selectedRow
            ? {
                '--plan-color': String(
                  selectedRow.task.colorHex ??
                    store.state.courses.find((c) => c.id === selectedRow?.task.courseID)
                      ?.colorHex ??
                    store.state.accentColor,
                ),
              }
            : undefined
        "
      >
        <template v-if="selectedRow">
          <h2>{{ selectedRow.task.title }}</h2>
          <p class="muted">
            {{ selectedRow.task.kind }} ·
            {{ readPlan(toRaw(selectedRow.task)).origin === 'fixed' ? '固定计划' : '活动计划' }}
          </p>
          <PlanMaterials
            :key="selectedRow.key"
            :ids="selectedRow.task.materialIDs"
            :origin="origin"
          />
          <dl>
            <dt>执行时间</dt>
            <dd>
              {{
                selectedRow.task.hasExecutionTime === false
                  ? '未安排'
                  : label(selectedRow.task.startsAt)
              }}
            </dd>
            <template
              v-if="
                readPlan(toRaw(selectedRow.task)).hasExecutionTime &&
                selectedRow.task.endsAt != null
              "
              ><dt>结束时间</dt>
              <dd>{{ label(selectedRow.task.endsAt) }}</dd></template
            >
            <template v-if="selectedRow.task.repeatRule"
              ><dt>重复</dt>
              <dd>{{ repeatLabel(selectedRow.task) }}</dd></template
            >
            <dt>截止时间</dt>
            <dd :class="{ overdue: planIsOverdue(toRaw(selectedRow.task), clockNow) }">
              {{
                selectedRow.task.deadline == null ? '无截止时间' : label(selectedRow.task.deadline)
              }}
            </dd>
            <dt>所属课程</dt>
            <dd>
              {{
                store.state.courses.find((c) => c.id === selectedRow?.task.courseID)?.name || '无'
              }}
            </dd>
            <dt>地点</dt>
            <dd>{{ selectedRow.task.location || '未设置' }}</dd>
          </dl>
          <p class="wrap">{{ selectedRow.task.content }}</p>
          <button @click="edit(selectedRow)">编辑所选计划</button>
        </template>
        <div v-else class="empty-state compact">
          <CalendarDays :size="32" />
          <h3>{{ selection.length > 1 ? `已选择 ${selection.length} 项计划` : '选择一个计划' }}</h3>
          <p>
            {{
              selection.length > 1 ? '可批量删除，选择单项查看详情。' : '查看时间、课程与计划详情。'
            }}
          </p>
        </div>
      </aside>
    </div>
    <div class="plan-selection-bar" v-if="selectedIDs.length">
      <span>已选择 {{ selectedIDs.length }} 项计划</span>
      <button :disabled="!!store.busy" class="danger-text" @click="deleteSelected">
        <Trash2 :size="15" />删除所选计划
      </button>
      <button @click="clearSelection">取消选择</button>
    </div>
    <PluginSelectionActions target="plans" :ids="selectedIDs" v-slot="{ available, open }">
      <PlanActions
        v-if="context"
        :x="context.x"
        :y="context.y"
        :count="selectedIDs.length"
        :has-plugin-actions="available"
        @plugins="
          context = null;
          open();
        "
        @close="context = null"
        @remove="deleteSelected"
        @edit="
          context = null;
          selectedRow && edit(selectedRow);
        "
      />
    </PluginSelectionActions>
    <footer v-if="embedded" class="embedded-footer">
      <button @click="emit('close')">完成</button>
    </footer>
    <TaskEditor
      v-if="editing"
      :task="editing.task"
      :occurrence="editing.occurrence"
      @close="editing = null"
    /><Modal v-if="historyPlan" title="计划临时变更" @close="historyID = null"
      ><div class="form-stack">
        <p class="muted">
          {{ historyPlan.title }} · {{ exceptions.length }} 次临时变更。每次变更以原始发生时间定位。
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
            <button @click="editException(entry.occurrence)">编辑本次</button
            ><button
              v-if="entry.change.cancelledAt != null"
              @click="
                status(
                  {
                    key: entry.occurrence.id,
                    task: entry.occurrence.task,
                    occurrence: entry.occurrence,
                  },
                  'restore',
                )
              "
            >
              恢复本次安排</button
            ><button
              @click="
                status(
                  {
                    key: entry.occurrence.id,
                    task: entry.occurrence.task,
                    occurrence: entry.occurrence,
                  },
                  'resetOccurrence',
                )
              "
            >
              还原本次变更
            </button>
          </div>
        </div>
        <p v-if="!exceptions.length" class="muted">没有临时变更。</p>
      </div></Modal
    ><Modal v-if="operation" :title="actionNames[operation.action]" @close="operation = null"
      ><div class="form-stack">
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
          <span class="spacer" /><button @click="operation = null">返回</button
          ><button class="primary" :disabled="!!store.busy" @click="applyOperation">
            {{ confirmingSubmission ? '确认已提交' : actionButtons[operation.action] }}
          </button>
        </div>
      </div></Modal
    >
  </section>
</template>

<style scoped>
.plan-detail:has(h2) {
  background: color-mix(in srgb, var(--plan-color) 8%, var(--bg));
}
.plan-detail:has(h2) > .muted {
  border-left: 3px solid var(--plan-color);
  padding-left: 8px;
}
</style>

<style scoped>
.plan-list-workspace .plan-row,
.plan-list-workspace .plan-columns {
  grid-template-columns: 64px minmax(145px, 1fr) 95px 60px 112px;
  min-width: 516px;
}
.plan-columns > span:first-child {
  white-space: nowrap;
}
.plan-list-workspace .workspace-header {
  flex-wrap: wrap;
}
.plan-list-workspace .heading-block {
  flex: 1 1 320px;
}
.plan-list-workspace .workspace-header .toolbar-controls {
  flex-wrap: wrap;
  justify-content: flex-end;
  max-width: 100%;
  margin-left: auto;
}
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
.plan-selection-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 10px 20px;
  border-top: 1px solid var(--border);
  background: var(--surface);
}
.plan-selection-bar span {
  margin-right: auto;
  font-size: 12px;
}
.plan-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
</style>

<style scoped>
.overdue {
  color: #d94a4a;
}
.plan-date {
  white-space: normal;
  font-variant-numeric: tabular-nums;
}
.embedded {
  height: min(570px, calc(100vh - 160px));
  min-height: 280px;
}
.embedded .workspace-header {
  padding: 14px 18px;
}
.embedded .workspace-header h1 {
  font-size: 18px;
}
.embedded .filter-bar {
  padding-inline: 18px;
}
.embedded .plans-list-body {
  min-height: 0;
}
.embedded-footer {
  display: flex;
  flex: none;
  justify-content: flex-end;
  padding: 10px 18px;
  border-top: 1px solid var(--border);
}
</style>
