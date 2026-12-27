<script setup lang="ts">
import { computed, ref, shallowRef, toRaw, watch } from 'vue';
import { CalendarDays, List, Plus, Search, Trash2, Undo2 } from 'lucide-vue-next';
import { dateMs, type StudyTask } from '../../shared/model';
import type { PlanOccurrence } from '../../shared/plans';
import { useLibrary, type PlanOrigin } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';
import { confirmSubmission } from '../composables/assignment-submission';
import { matchesPlanStatus, planVariants, type PlanFilter } from '../composables/plan-filter';
import { usePlanSelection } from '../composables/usePlanSelection';
import { useStudyDay } from '../composables/useStudyDay';
import TaskEditor from '../components/TaskEditor.vue';
import PlanActions from '../components/PlanActions.vue';
import PluginSelectionActions from '../components/PluginSelectionActions.vue';
import PlanListRow from '../components/plans/PlanListRow.vue';
import PlanListDetail from '../components/plans/PlanListDetail.vue';
import PlanOperationDialog from '../components/plans/PlanOperationDialog.vue';
import PlanHistoryDialog from '../components/plans/PlanHistoryDialog.vue';
import type { PlanAction, PlanOperation } from '../components/plans/plan-list';

const props = defineProps<{ embedded?: boolean; panel?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const api = window.teachshelf;
const { now: clockNow } = useStudyDay();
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
const operation = shallowRef<PlanOperation | null>(null);
const historyPlan = computed(() => store.state.tasks.find((task) => task.id === historyID.value));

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
const rows = computed(() => {
  const due = (task: StudyTask) =>
    task.deadline != null
      ? dateMs(task.deadline)
      : (task.hasExecutionTime ?? task.deadline == null)
        ? dateMs(task.startsAt)
        : Number.POSITIVE_INFINITY;
  return store.state.tasks
    .filter((task) => planVariants(toRaw(task)).some(matches))
    .sort(
      (a, b) =>
        Number(a.cancelledAt != null) - Number(b.cancelledAt != null) ||
        Number(a.completedAt != null) - Number(b.completedAt != null) ||
        (due(a) === due(b) ? 0 : due(a) - due(b)) ||
        a.title.localeCompare(b.title, 'zh-CN', { numeric: true }),
    );
});

const {
  selectedIDs,
  selectedSet,
  selectedKey,
  selectedTask,
  contextMenu,
  showContext,
  clearSelection,
  select,
  deleteSelected,
  listKey,
} = usePlanSelection(rows, edit, restored?.selectedKey);
watch(
  () => [store.workspaceID, store.route, filter.value, query.value, courseID.value],
  clearSelection,
);
const origin = computed<PlanOrigin>(() => ({
  kind: 'list',
  embedded: !!props.embedded,
  query: query.value,
  filter: filter.value,
  courseID: courseID.value,
  selectedKey: selectedKey.value,
  historyID: historyID.value,
}));

function edit(task: StudyTask, occurrence?: PlanOccurrence) {
  historyID.value = null;
  editing.value = { task, occurrence };
}
async function status(task: StudyTask, action: PlanAction, occurrence?: PlanOccurrence) {
  const guard = store.workspaceGuard();
  if (!task.repeatRule && (action === 'complete' || action === 'reopen')) {
    if (action === 'complete' && task.kind === '作业' && !(await confirmSubmission(task))) return;
    await store.change(
      () => api.setPlanStatus(task.id, action, 'all', undefined, guard),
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
  operation.value = { task, occurrence, action, guard };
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
    <header class="workspace-header" :class="{ 'shortcut-header': !embedded && !panel }">
      <div class="heading-block">
        <div class="heading-line">
          <h1 v-if="!panel && !embedded">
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
        <PlanListRow
          v-for="task in rows"
          :key="task.id"
          :task="task"
          :selected="selectedSet.has(task.id)"
          :matching-exception="!matches(task)"
          :clock-now="clockNow"
          @select="select"
          @context="showContext"
          @edit="edit"
          @history="historyID = $event"
          @status="status"
        />
      </div>
      <PlanListDetail
        v-if="!panel || selectedTask"
        :task="selectedTask"
        :count="selectedIDs.length"
        :origin="origin"
        :clock-now="clockNow"
        @edit="edit"
      />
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
        v-if="contextMenu"
        :x="contextMenu.x"
        :y="contextMenu.y"
        :count="selectedIDs.length"
        :has-plugin-actions="available"
        @plugins="
          contextMenu = undefined;
          open();
        "
        @close="contextMenu = undefined"
        @remove="deleteSelected"
        @edit="
          contextMenu = undefined;
          selectedTask && edit(selectedTask);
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
    />
    <PlanHistoryDialog
      v-if="historyPlan"
      :task="historyPlan"
      :origin="origin"
      @edit="edit"
      @status="status"
      @close="historyID = null"
    />
    <PlanOperationDialog v-if="operation" :operation="operation" @close="operation = null" />
  </section>
</template>
<style scoped>
.plan-list-workspace .plan-row,
.plan-list-workspace .plan-columns {
  grid-template-columns: 64px minmax(145px, 1fr) 95px 60px 112px;
  min-width: 516px;
}
.plan-columns > span:first-child {
  white-space: nowrap;
}
.plan-columns > span:last-child {
  text-align: right;
  padding-right: 6px;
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
.embedded {
  height: min(570px, calc(100vh - 160px));
  min-height: 280px;
}
.embedded .workspace-header {
  padding: 14px 18px;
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
