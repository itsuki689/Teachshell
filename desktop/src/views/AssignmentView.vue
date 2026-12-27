<script setup lang="ts">
import { computed, ref, shallowRef, toRaw, watch } from 'vue';
import {
  ClipboardList,
  FolderOpen,
  Paperclip,
  Plus,
  Repeat2,
  Search,
  Undo2,
} from 'lucide-vue-next';
import {
  assignmentDeadline,
  assignmentLabels,
  assignmentRows,
  assignmentStatus,
  type AssignmentStatus,
} from '../../shared/assignments';
import { dateMs, type SwiftDate } from '../../shared/model';
import type { PlanOccurrence } from '../../shared/plans';
import { shanghaiDayKey } from '../../shared/timetable';
import { confirmSubmission } from '../composables/assignment-submission';
import { useStudyDay } from '../composables/useStudyDay';
import { useLibrary } from '../stores/library';
import PlanMaterials from '../components/PlanMaterials.vue';
import TaskEditor from '../components/TaskEditor.vue';

const store = useLibrary();
const { day, now } = useStudyDay();
const course = ref('');
const query = ref('');
const filters = { all: '全部', pending: '未提交', ready: '待提交', complete: '已提交' };
const filter = ref<keyof typeof filters>('all');
const editing = shallowRef<PlanOccurrence | null>();
const expanded = ref('');
const courses = computed(() => new Map(store.state.courses.map((c) => [c.id, c])));
watch(courses, (next) => {
  if (course.value && !next.has(course.value)) course.value = '';
});
const allRows = computed(() => assignmentRows(toRaw(store.state.tasks), day.value));
const matching = computed(() => {
  const terms = query.value.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return allRows.value.filter(({ task }) => {
    if (course.value && task.courseID !== course.value) return false;
    if (!terms.length) return true;
    const key = [task.title, task.content, courseName(task.courseID)].join(' ').toLocaleLowerCase();
    return terms.every((t) => key.includes(t));
  });
});
const counts = computed(() => {
  const rows = matching.value;
  const complete = rows.filter((r) => r.task.completedAt != null).length;
  return {
    all: rows.length,
    pending: rows.length - complete,
    ready: rows.filter((r) => assignmentStatus(r.task) === 'ready').length,
    complete,
  };
});
const rows = computed(() =>
  matching.value.filter(({ task }) => {
    const value = filter.value;
    if (value === 'all') return true;
    return value === 'pending' ? task.completedAt == null : assignmentStatus(task) === value;
  }),
);
const hasRepeats = computed(() => allRows.value.some((row) => row.task.repeatRule));
function courseName(id?: string) {
  return id ? courses.value.get(id)?.name || '未关联课程' : '未关联课程';
}
function when(date: SwiftDate, allDay = false) {
  const key = shanghaiDayKey(date);
  const label =
    key === day.value ? '今天' : key.slice(0, 4) === day.value.slice(0, 4) ? key.slice(5) : key;
  return (
    label +
    (allDay
      ? ''
      : ' ' +
        new Date(dateMs(date)).toLocaleTimeString('zh-CN', {
          timeZone: 'Asia/Shanghai',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }))
  );
}
function deadlineLabel({ task }: PlanOccurrence) {
  return task.deadline == null ? '无截止时间' : when(task.deadline, task.deadlineIsAllDay);
}
function overdue(row: PlanOccurrence) {
  return row.task.completedAt == null && assignmentDeadline(row.task) < now.value;
}
async function update(row: PlanOccurrence, event: Event) {
  const select = event.target as HTMLSelectElement;
  const value = select.value as AssignmentStatus;
  select.value = assignmentStatus(row.task);
  const guard = store.workspaceGuard();
  if (!guard || store.busy || value === select.value) return;
  if (value === 'complete' && !(await confirmSubmission(row.task))) return;
  await store.change(
    () =>
      window.teachshelf.setPlanStatus(
        row.task.id,
        value,
        row.task.repeatRule ? 'thisOccurrence' : 'all',
        row.originalDate,
        guard,
      ),
    '作业已更新为「' + assignmentLabels[value] + '」',
  );
}
async function undo() {
  const guard = store.workspaceGuard();
  if (guard)
    await store.change(() => window.teachshelf.undoPlanChange(guard), '已撤销上次计划修改');
}
</script>

<template>
  <section class="workspace assignments" aria-label="作业中心">
    <header class="workspace-header shortcut-header">
      <div class="heading-block">
        <h1>作业中心</h1>
        <p>待提交的作业保留已设置的截止提醒，确认提交后停止。</p>
      </div>
      <div class="toolbar-controls">
        <button
          v-if="store.snapshot?.canUndoPlan"
          class="icon-button"
          aria-label="撤销上次计划修改"
          title="撤销上次计划修改"
          :disabled="!!store.busy"
          @click="undo"
        >
          <Undo2 :size="16" />
        </button>
        <button @click="store.openHomework(course || undefined)">
          <FolderOpen :size="15" />作业文件夹
        </button>
        <button class="primary" @click="editing = null"><Plus :size="15" />新建作业</button>
      </div>
    </header>
    <div class="filter-bar">
      <div class="segmented" role="group" aria-label="筛选作业状态">
        <button
          v-for="(title, key) in filters"
          :key="key"
          :class="{ active: filter === key }"
          :aria-pressed="filter === key"
          @click="filter = key"
        >
          {{ title }} {{ counts[key] }}
        </button>
      </div>
      <select v-choice v-model="course" aria-label="筛选作业课程">
        <option value="">全部课程</option>
        <option v-for="c in store.state.courses" :key="c.id" :value="c.id">{{ c.name }}</option>
      </select>
      <label class="search-field"
        ><Search :size="14" /><input
          v-model="query"
          type="search"
          placeholder="搜索作业与课程"
          aria-label="搜索作业与课程"
      /></label>
    </div>
    <div class="assignment-list" data-scroll-elastic>
      <div class="empty-state" v-if="!rows.length">
        <ClipboardList :size="33" />
        <h2>{{ allRows.length ? '没有符合筛选条件的作业' : '还没有作业' }}</h2>
        <button
          v-if="allRows.length"
          @click="
            filter = 'all';
            course = '';
            query = '';
          "
        >
          清除筛选
        </button>
        <p v-else>新建作业，或在计划编辑器中把类型设为「作业」。</p>
      </div>
      <template v-else>
        <div class="assignment-grid headings" aria-hidden="true">
          <span>作业</span><span>课程</span><span>截止时间</span><span>提交状态</span><span></span>
        </div>
        <article v-for="row in rows" :key="row.id" :data-id="row.id" class="assignment-row">
          <div class="assignment-grid">
            <div class="name">
              <button
                class="title"
                :title="row.task.title"
                :aria-label="'编辑作业 ' + row.task.title"
                @click="editing = row"
              >
                <strong>{{ row.task.title }}</strong>
              </button>
              <small
                v-if="
                  row.task.repeatRule || row.task.materialIDs.length || row.task.completedAt != null
                "
              >
                <span v-if="row.task.repeatRule"
                  ><Repeat2 :size="12" />{{ when(row.originalDate, true) }} 本次</span
                >
                <span v-if="row.task.completedAt != null"
                  >{{ when(row.task.completedAt) }} 提交</span
                >
                <button
                  v-if="row.task.materialIDs.length"
                  class="links"
                  :aria-expanded="expanded === row.id"
                  :aria-label="'关联资料 ' + row.task.title"
                  @click="expanded = expanded === row.id ? '' : row.id"
                >
                  <Paperclip :size="12" />{{ row.task.materialIDs.length }} 份资料
                </button>
              </small>
            </div>
            <button
              v-if="row.task.courseID && courses.has(row.task.courseID)"
              :title="'打开课程资料 ' + courseName(row.task.courseID)"
              class="course"
              @click="store.navigate('course:' + row.task.courseID)"
            >
              <span>{{ courseName(row.task.courseID) }}</span>
            </button>
            <span v-else class="muted">未关联课程</span>
            <div class="deadline" :class="{ 'danger-text': overdue(row) }">
              {{ deadlineLabel(row) }}<small v-if="overdue(row)">已逾期</small>
            </div>
            <select
              v-choice
              :value="assignmentStatus(row.task)"
              :class="assignmentStatus(row.task)"
              :aria-label="'作业状态 ' + row.task.title"
              :disabled="!!store.busy"
              @change="update(row, $event)"
            >
              <option v-for="(label, key) in assignmentLabels" :key="key" :value="key">
                {{ label }}
              </option>
            </select>
            <button
              class="icon-button"
              :title="'打开作业文件夹 ' + courseName(row.task.courseID)"
              :aria-label="'打开作业文件夹 ' + row.task.title"
              @click="store.openHomework(row.task.courseID)"
            >
              <FolderOpen :size="17" />
            </button>
          </div>
          <PlanMaterials v-if="expanded === row.id" :ids="row.task.materialIDs" />
        </article>
        <p v-if="hasRepeats" class="field-note repeat-note">
          重复作业逐次记录进度。保留已修改的各次安排，另显示最近一次往期和未来 30
          天的安排。间隔较长时显示下次安排。
        </p>
      </template>
    </div>
    <TaskEditor
      v-if="editing !== undefined"
      :creating-assignment="editing === null"
      :task="editing?.task"
      :occurrence="editing ?? undefined"
      initial-preset="linked"
      :initial-course-i-d="course || undefined"
      @close="editing = undefined"
    />
  </section>
</template>

<style scoped>
.assignments {
  container-type: inline-size;
}
.workspace-header,
.filter-bar {
  flex-wrap: wrap;
}
.segmented button {
  font-size: 12px;
}
.assignment-list {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 0 24px 24px;
}
.assignment-grid {
  display: grid;
  grid-template-columns: minmax(145px, 1.6fr) minmax(84px, 1fr) minmax(98px, 0.75fr) 130px 30px;
  align-items: center;
  gap: 14px;
}
.headings {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--bg);
  padding: 8px 0;
  font-size: 12px;
  color: var(--muted);
  border-bottom: 1px solid var(--border);
}
.assignment-row {
  padding: 13px 0;
  border-bottom: 1px solid var(--border);
  font-size: 13px;
}
.name {
  min-width: 0;
}
.name small,
.name small span {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.name small {
  color: var(--muted);
  margin-top: 5px;
  gap: 9px;
}
.title,
.course,
.links {
  padding: 0;
  border: 0;
  min-height: 20px;
  text-align: left;
  justify-content: flex-start;
  background: transparent;
  max-width: 100%;
  font-size: inherit;
}
.course,
.links {
  color: color-mix(in srgb, var(--accent) 72%, var(--text));
}
.title strong,
.course span {
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
.assignment-grid select {
  min-width: 0;
  width: 100%;
  font-size: 12px;
}
.working {
  color: color-mix(in srgb, var(--accent) 78%, var(--text));
}
.ready {
  color: color-mix(in srgb, #d78400 75%, var(--text));
  background-color: color-mix(in srgb, #d78400 9%, var(--bg));
}
.complete {
  color: color-mix(in srgb, #269864 78%, var(--text));
}
.deadline {
  font-variant-numeric: tabular-nums;
}
.deadline small {
  display: block;
  margin-top: 3px;
}
.repeat-note {
  margin-top: 12px;
}
@container (max-width:700px) {
  .assignment-grid {
    column-gap: 8px;
    grid-template-columns: minmax(115px, 1.5fr) minmax(66px, 1fr) 94px 120px 25px;
  }
  .assignment-list {
    padding: 0 15px;
  }
}
@container (max-width:510px) {
  .headings {
    display: none;
  }
  .assignment-row .assignment-grid {
    grid-template-columns: minmax(0, 1fr) 122px 28px;
  }
  .name {
    grid-column: 1 / 3;
  }
  .assignment-grid > .icon-button {
    grid-area: 1/3;
  }
  .deadline {
    grid-area: 3/1;
  }
  .assignment-grid > select {
    grid-area: 2/2/4/4;
  }
}
</style>
