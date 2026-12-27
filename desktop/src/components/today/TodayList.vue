<script setup lang="ts">
import { computed, toRaw } from 'vue';
import {
  BookOpen,
  CalendarDays,
  ChevronRight,
  Circle,
  CircleCheck,
  ClipboardList,
  FolderOpen,
  ListChecks,
} from 'lucide-vue-next';
import { assignmentLabels, assignmentRows, assignmentStatus } from '../../../shared/assignments';
import type { PlanOccurrence } from '../../../shared/plans';
import type { ScheduleEvent } from '../../../shared/schedule';
import { shanghaiDayKey } from '../../../shared/timetable';
import { confirmSubmission } from '../../composables/assignment-submission';
import type { TodayGroup } from '../../composables/useTodayEvents';
import { useLibrary } from '../../stores/library';

const props = defineProps<{
  columns: TodayGroup[][];
  day: string;
  courseNames: ReadonlyMap<string, string>;
}>();
const emit = defineEmits<{
  open: [event: ScheduleEvent];
  editAssignment: [plan: PlanOccurrence];
}>();
const store = useLibrary();
const ready = computed(() => assignmentRows(toRaw(store.state.tasks), props.day, true));

function statusLabel(event: ScheduleEvent) {
  return (
    (event.plan?.task.kind === '作业'
      ? event.completed
        ? '撤销提交'
        : '标记已提交'
      : event.completed
        ? '恢复待完成'
        : '标记完成') +
    (event.plan?.task.repeatRule ? '（仅本次）' : '') +
    ' ' +
    event.title
  );
}
async function toggle(plan: PlanOccurrence) {
  if (store.busy) return;
  const assignment = plan.task.kind === '作业';
  const completed = plan.task.completedAt != null;
  const guard = store.workspaceGuard();
  if (assignment && !completed && !(await confirmSubmission(plan.task))) return;
  await store.change(
    () =>
      window.teachshelf.setPlanStatus(
        plan.task.id,
        completed ? 'reopen' : 'complete',
        plan.task.repeatRule ? 'thisOccurrence' : 'all',
        plan.originalDate,
        guard,
      ),
    assignment
      ? completed
        ? '已撤销提交'
        : '已记录提交'
      : completed
        ? '已恢复待完成'
        : '已完成计划',
  );
}
</script>

<template>
  <div class="columns">
    <div v-for="column in columns" :key="column[0].id" class="column">
      <section v-if="column[0].id === 'agenda'" class="assignment-links" aria-label="作业快捷入口">
        <div class="shortcuts-row">
          <button @click="store.navigate('assignments')">
            <ClipboardList :size="15" />作业中心<span v-if="ready.length"
              >{{ ready.length }} 项待提交</span
            >
          </button>
          <button @click="store.openHomework()"><FolderOpen :size="15" />作业文件夹</button>
        </div>
        <div v-for="row in ready.slice(0, 3)" :key="row.id" class="entry">
          <button
            class="open-event"
            :title="row.task.title"
            :aria-label="'编辑待提交作业 ' + row.task.title"
            @click="emit('editAssignment', row)"
          >
            <span class="entry-copy">
              <strong>{{ row.task.title }}</strong>
              <span class="subtitle"
                >待提交<template v-if="row.task.courseID && courseNames.has(row.task.courseID)">
                  · {{ courseNames.get(row.task.courseID) }}</template
                ><template v-if="row.task.deadline != null">
                  · {{ shanghaiDayKey(row.task.deadline) }} 截止</template
                ></span
              >
            </span>
          </button>
          <button
            class="toggle submit"
            :aria-label="'确认已提交 ' + row.task.title"
            :disabled="!!store.busy"
            @click="toggle(row)"
          >
            确认已提交
          </button>
        </div>
        <button
          v-if="ready.length > 3"
          class="toggle submit"
          @click="store.navigate('assignments')"
        >
          查看全部 {{ ready.length }} 项待提交作业
        </button>
      </section>
      <section v-for="group in column" :key="group.id" :class="group.id" :aria-label="group.title">
        <h2>
          <CalendarDays v-if="group.id === 'agenda'" :size="17" />
          <ListChecks v-else-if="group.id === 'due'" :size="17" />
          {{ group.title }}<span>{{ group.entries.length }}</span>
        </h2>
        <p v-if="!group.entries.length" class="empty">{{ group.empty }}</p>
        <div
          v-for="{ event, time, details, late, courseID, countdown } in group.entries"
          :key="event.id"
          class="entry"
          :class="{ done: event.completed, late }"
        >
          <button
            class="open-event"
            :aria-label="(event.meeting ? '课程详情 ' : '编辑计划 ') + event.title"
            :title="[event.title, time, details].filter(Boolean).join(' · ')"
            @click="emit('open', event)"
          >
            <span
              v-if="!event.deadline"
              class="stripe"
              :style="{ backgroundColor: event.color }"
            ></span>
            <span class="entry-copy">
              <strong>{{ event.title }}</strong>
              <span class="subtitle">
                <strong v-if="countdown" class="class-countdown"
                  >下节课 · {{ countdown }} ·
                </strong>
                {{ time
                }}<template v-if="event.plan?.task.kind === '作业'">
                  · {{ assignmentLabels[assignmentStatus(event.plan.task)] }}</template
                ><template v-else-if="event.completed"> · 已完成</template>
                <template v-if="late"> · 已逾期</template>
                <template v-if="!event.meeting && details"> · {{ details }}</template>
              </span>
              <span v-if="event.meeting && details" class="subtitle">{{ details }}</span>
            </span>
          </button>
          <button
            v-if="courseID"
            class="toggle"
            :aria-label="'打开课程资料 ' + event.title"
            title="打开课程资料"
            @click="store.navigate('course:' + courseID)"
          >
            <BookOpen :size="16" />
          </button>
          <button
            v-if="courseID || event.plan?.task.kind === '作业'"
            class="toggle"
            :aria-label="'打开作业文件夹 ' + event.title"
            title="打开作业文件夹"
            @click="store.openHomework(courseID)"
          >
            <FolderOpen :size="16" />
          </button>
          <button
            v-if="event.plan?.task.completionRequired"
            :disabled="!!store.busy"
            class="toggle"
            :title="statusLabel(event)"
            :aria-label="statusLabel(event)"
            @click="toggle(event.plan)"
          >
            <CircleCheck v-if="event.completed" :size="19" /><Circle v-else :size="19" />
          </button>
          <button
            v-else
            class="toggle"
            :aria-label="'查看详情 ' + event.title"
            @click="emit('open', event)"
          >
            <ChevronRight :size="15" />
          </button>
        </div>
        <p
          v-if="group.id === 'overdue' && group.entries.some((e) => e.event.plan?.task.repeatRule)"
          class="hint"
        >
          重复计划只列出最近一次逾期。
        </p>
      </section>
    </div>
  </div>
</template>

<style scoped>
h2,
.entry {
  display: flex;
  align-items: center;
}
.class-countdown,
.toggle.submit {
  color: color-mix(in srgb, var(--accent) 78%, var(--text));
}
.toggle.submit {
  font-size: 12px;
}
.shortcuts-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}
.shortcuts-row button {
  flex: 1;
  font-size: 12px;
}
.shortcuts-row span {
  color: color-mix(in srgb, #d78400 72%, var(--text));
  font-size: 11px;
}

.entry-copy > * {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.subtitle,
.hint,
.empty {
  color: color-mix(in srgb, var(--muted) 80%, var(--text));
  font-size: 12px;
}
.columns {
  display: grid;
  grid-template-columns: minmax(0, 1.06fr) minmax(0, 1fr);
  gap: 32px;
}
.column {
  min-width: 0;
}
.column > section + section {
  margin-top: 22px;
}
h2 {
  font-size: 15px;
  gap: 7px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}
h2 span {
  font-size: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
h2 svg,
.done .toggle,
.toggle:hover {
  color: var(--accent);
}
.empty {
  padding: 15px 2px;
}
.entry {
  gap: 4px;
  padding: 3px 0;
}
.entry + .entry {
  border-top: 1px solid color-mix(in srgb, var(--border) 65%, transparent);
}
.open-event {
  flex: 1;
  padding: 9px 7px;
  min-width: 0;
  text-align: left;
  gap: 11px;
}
.open-event,
.toggle {
  border: 0;
  background: transparent;
}
.stripe {
  width: 4px;
  align-self: stretch;
  flex-shrink: 0;
  border-radius: 6px;
}
.entry-copy {
  display: grid;
  gap: 5px;
  min-width: 0;
  flex: 1;
}
.entry > .toggle:not(.submit) {
  flex: 0 0 34px;
  height: 34px;
}
.toggle {
  color: var(--muted);
  padding: 7px;
}
.done strong {
  text-decoration: line-through;
  color: var(--muted);
}
.late .subtitle {
  color: var(--danger);
}
.hint {
  margin-top: 4px;
}

@container (max-width:790px) {
  .columns {
    gap: 22px;
  }
}
@container (max-width:610px) {
  .columns {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
