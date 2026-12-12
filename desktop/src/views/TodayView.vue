<script setup lang="ts">
import { computed, ref, shallowRef, toRaw } from 'vue';
import {
  Bell,
  CalendarDays,
  ChevronRight,
  Circle,
  CircleCheck,
  Clock3,
  ClipboardList,
  FolderOpen,
  BookOpen,
  ListChecks,
  Plus,
} from 'lucide-vue-next';
import { dateMs } from '../../shared/model';
import { assignmentLabels, assignmentRows, assignmentStatus } from '../../shared/assignments';
import type { WorkspaceGuard } from '../../shared/api';
import type { PlanOccurrence } from '../../shared/plans';
import { confirmSubmission } from '../composables/assignment-submission';
import { useStudyDay } from '../composables/useStudyDay';
import TermSettingsDialog from '../components/schedule/TermSettingsDialog.vue';
import {
  shanghaiDayKey,
  timetableSectionCount,
  timetableWeek,
  type TimetableTerm,
} from '../../shared/timetable';
import type { ScheduleEvent } from '../../shared/schedule';
import { todayFocus, todayOverview, todaySelection } from '../../shared/today';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';
import TaskEditor from '../components/TaskEditor.vue';
import ScheduleMeetingDetails from '../components/ScheduleMeetingDetails.vue';

defineProps<{ libraryName?: string }>();
const store = useLibrary(),
  ui = useWorkspaceUI();
const { day, now } = useStudyDay();
const terms = computed(() => store.state.timetableTerms as unknown as TimetableTerm[]);
const missingDate = computed(() => terms.value.find((t) => t.weekOneMonday == null));
const week = computed(() =>
  terms.value.map((t) => timetableWeek(t, day.value + 'T00:00:00+08:00')).find((n) => n != null),
);
const settings = shallowRef<{ term: TimetableTerm; sections: number; expected: WorkspaceGuard }>();
function setDate() {
  const expected = store.workspaceGuard(),
    term = missingDate.value;
  if (expected && term) settings.value = { term, sections: timetableSectionCount(term), expected };
}
const ready = computed(() => assignmentRows(toRaw(store.state.tasks), day.value, true));
const draft = shallowRef<PlanOccurrence>();
const dateLabel = computed(() =>
  new Date(now.value).toLocaleDateString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }),
);
const overview = computed(() => todayOverview(toRaw(store.state), day.value));
const nextClass = computed(() =>
  overview.value.agenda.find((e) => e.meeting && e.endDate != null && dateMs(e.date) >= now.value),
);
function countdown(event: ScheduleEvent) {
  const minutes = Math.ceil((dateMs(event.date) - now.value) / 60000);
  return minutes <= 0
    ? '现在上课'
    : minutes < 60
      ? minutes + ' 分钟后上课'
      : Math.floor(minutes / 60) +
        ' 小时' +
        (minutes % 60 ? ' ' + (minutes % 60) + ' 分钟' : '') +
        '后上课';
}
const focus = computed(() => {
  const next = todayFocus(overview.value, now.value);
  if (next) return next;
  // Keep missed work visible when there are no more events today.
  const late = overview.value.due.find(isLate) ?? overview.value.overdue[0];
  if (late) return { event: late, label: '已逾期' };
});
const progress = computed(() =>
  overview.value.total ? overview.value.completed / overview.value.total : 0,
);
const courseNames = computed(() => new Map(store.state.courses.map((c) => [c.id, c.name])));
const columns = computed(() => {
  const { agenda, due, overdue, upcoming } = overview.value;
  return [
    [{ id: 'agenda', title: '今日日程', events: agenda, empty: '今天没有课程或日程' }],
    [
      { id: 'due', title: '今日截止', events: due, empty: '今天没有截止事项' },
      { id: 'overdue', title: '已逾期', events: overdue, empty: '没有往日逾期任务' },
      { id: 'upcoming', title: '未来 7 天截止', events: upcoming, empty: '未来 7 天没有待交任务' },
    ],
  ];
});
const editing = shallowRef<ScheduleEvent>();
const creating = ref<{ day: string; courseID?: string }>();
function create(date: string, courseID?: string) {
  editing.value = undefined;
  creating.value = { day: date, courseID };
}
async function schedule(termID = '') {
  if (!(await ui.openSchedule(termID ? 'week' : 'agenda'))) return;
  ui.day = day.value;
  const { termID: _, ...filters } = todaySelection;
  ui.timetableTermID = termID;
  Object.assign(ui.scheduleFilters, filters);
}
function details(event: ScheduleEvent) {
  const task = event.plan?.task;
  const course = task?.courseID && courseNames.value.get(task.courseID);
  return [
    event.meeting?.rescheduleID ? '调课' : '',
    event.meeting?.meeting.teacher || course || task?.courseNameSnapshot,
    event.location,
  ]
    .filter(Boolean)
    .join(' · ');
}
function timeLabel(event: ScheduleEvent) {
  const date = shanghaiDayKey(event.date);
  if (!event.deadline || date === day.value) return event.time;
  const label = date.slice(0, 4) === day.value.slice(0, 4) ? date.slice(5) : date;
  return event.allDay ? label : label + ' ' + event.time.split(' ')[0];
}
function isLate(event: ScheduleEvent) {
  return (
    event.plan?.task.completionRequired &&
    event.deadline &&
    !event.completed &&
    (event.allDay ? shanghaiDayKey(event.date) < day.value : dateMs(event.date) < now.value)
  );
}
function courseID(event: ScheduleEvent) {
  const id = event.meeting?.meeting.courseID ?? event.plan?.task.courseID;
  if (id && courseNames.value.has(id)) return id;
}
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
  <section class="workspace today-workspace" :data-day="day" aria-label="今日概览">
    <div class="today-body">
      <header>
        <div class="heading-block">
          <h1>今日概览</h1>
          <p>
            {{ dateLabel }} · 北京时间<span v-if="week"> · 第 {{ week }} 教学周</span
            ><span v-if="libraryName"> · {{ libraryName }}</span>
          </p>
        </div>
        <button @click="store.navigate('reminders')"><Bell :size="15" />提醒</button>
        <button @click="schedule()"><CalendarDays :size="15" />查看日程</button>
        <button class="primary" @click="create(day)"><Plus :size="16" />新建计划</button>
      </header>
      <button class="missing" v-if="missingDate" @click="setDate" title="打开学期设置">
        <CalendarDays :size="15" /><span
          >「{{ missingDate.name }}」尚未设置开学日期，课程暂未加入今日安排</span
        ><strong>设置开学日期</strong>
      </button>
      <div class="summary">
        <button v-if="focus" class="spotlight" @click="editing = focus.event">
          <span class="eyebrow" :class="{ late: isLate(focus.event) }"
            ><Clock3 :size="14" />{{ focus.label }} · {{ timeLabel(focus.event) }}</span
          >
          <strong>{{ focus.event.title }}</strong>
          <span v-if="details(focus.event)" class="subtitle">{{ details(focus.event) }}</span>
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
          <strong v-if="overview.total"
            >已完成 {{ overview.completed }} / {{ overview.total }}</strong
          >
          <strong v-else>暂无需完成的计划</strong>
          <progress v-if="overview.total" :value="progress" max="1" aria-label="今日计划进度" />
        </div>
      </div>

      <div class="columns">
        <div v-for="column in columns" :key="column[0].id" class="column">
          <section
            v-if="column[0].id === 'agenda'"
            class="assignment-links"
            aria-label="作业快捷入口"
          >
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
                @click="draft = row"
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
          <section
            v-for="group in column"
            :key="group.id"
            :class="group.id"
            :aria-label="group.title"
          >
            <h2>
              <CalendarDays v-if="group.id === 'agenda'" :size="17" />
              <ListChecks v-else-if="group.id === 'due'" :size="17" />
              {{ group.title }}<span>{{ group.events.length }}</span>
            </h2>
            <p v-if="!group.events.length" class="empty">{{ group.empty }}</p>
            <div
              v-for="event in group.events"
              :key="event.id"
              class="entry"
              :class="{ done: event.completed, late: isLate(event) }"
            >
              <button
                class="open-event"
                :aria-label="(event.meeting ? '课程详情 ' : '编辑计划 ') + event.title"
                :title="[event.title, timeLabel(event), details(event)].filter(Boolean).join(' · ')"
                @click="editing = event"
              >
                <span
                  v-if="!event.deadline"
                  class="stripe"
                  :style="{ backgroundColor: event.color }"
                ></span>
                <span class="entry-copy">
                  <strong>{{ event.title }}</strong>
                  <span class="subtitle">
                    <strong v-if="event.id === nextClass?.id" class="class-countdown"
                      >下节课 · {{ countdown(event) }} ·
                    </strong>
                    {{ timeLabel(event)
                    }}<template v-if="event.plan?.task.kind === '作业'">
                      · {{ assignmentLabels[assignmentStatus(event.plan.task)] }}</template
                    ><template v-else-if="event.completed"> · 已完成</template>
                    <template v-if="isLate(event)"> · 已逾期</template>
                    <template v-if="!event.meeting && details(event)">
                      · {{ details(event) }}</template
                    >
                  </span>
                  <span v-if="event.meeting && details(event)" class="subtitle">{{
                    details(event)
                  }}</span>
                </span>
                <ChevronRight
                  v-if="!event.plan?.task.completionRequired"
                  :size="15"
                  class="chevron"
                />
              </button>
              <button
                v-if="courseID(event)"
                class="toggle"
                :aria-label="'打开课程资料 ' + event.title"
                title="打开课程资料"
                @click="store.navigate('course:' + courseID(event))"
              >
                <BookOpen :size="16" />
              </button>
              <button
                v-if="courseID(event) || event.plan?.task.kind === '作业'"
                class="toggle"
                :aria-label="'打开作业文件夹 ' + event.title"
                title="打开作业文件夹"
                @click="store.openHomework(courseID(event))"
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
            </div>
            <p
              v-if="group.id === 'overdue' && group.events.some((e) => e.plan?.task.repeatRule)"
              class="hint"
            >
              重复计划只列出最近一次逾期。
            </p>
          </section>
        </div>
      </div>
    </div>

    <TermSettingsDialog v-if="settings" v-bind="settings" @close="settings = undefined" />
    <TaskEditor v-if="draft" :task="draft.task" :occurrence="draft" @close="draft = undefined" />
    <TaskEditor
      v-if="creating"
      :initial-date="creating.day"
      :initial-course-i-d="creating.courseID"
      :initial-preset="creating.courseID ? 'linked' : undefined"
      @close="creating = undefined"
    />
    <TaskEditor
      v-if="editing?.plan"
      :task="store.state.tasks.find((t) => t.id === editing?.plan?.task.id)"
      :occurrence="editing.plan"
      @close="editing = undefined"
    />
    <ScheduleMeetingDetails
      v-if="editing?.meeting && editing.term"
      title="课程详情"
      :term-i-d="editing.term.id"
      :meeting-i-d="editing.meeting.meeting.id"
      :selected-date="shanghaiDayKey(editing.date)"
      :occurrence="editing.meeting"
      @close="editing = undefined"
      @changed="editing = undefined"
      @linked-plan="(id, date) => create(date, id)"
      @open-week="schedule"
    />
  </section>
</template>

<style scoped>
.today-workspace {
  overflow: auto;
  container-type: inline-size;
}
.today-body {
  width: min(1120px, 100%);
  margin: 0 auto;
  padding: 22px 26px 32px;
}
header,
h2,
.entry,
.eyebrow,
.summary {
  display: flex;
  align-items: center;
}
header {
  gap: 8px;
}
.missing {
  display: flex;
  margin-top: 14px;
  width: 100%;
  font-size: 12px;
  text-align: left;
}
.missing span {
  min-width: 0;
  flex: 1;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
.missing strong,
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
.heading-block {
  min-width: 0;
  flex: 1;
}
.heading-block p,
.entry-copy > *,
.spotlight > * {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.summary {
  margin: 20px 0 24px;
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
.subtitle,
.hint,
.empty {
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
.chevron,
.toggle {
  color: var(--muted);
}
.toggle {
  padding: 7px;
}
.done strong {
  text-decoration: line-through;
  color: var(--muted);
}
.eyebrow.late,
.late .subtitle {
  color: var(--danger);
}
.hint {
  margin-top: 4px;
}
@container (max-width:790px) {
  .today-body {
    padding: 20px 18px;
  }
  .columns {
    gap: 22px;
  }
}
@container (max-width:610px) {
  header {
    flex-wrap: wrap;
  }
  .heading-block {
    flex-basis: 100%;
  }
  .columns {
    grid-template-columns: minmax(0, 1fr);
  }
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
