<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import { Bell, CalendarDays, Plus } from 'lucide-vue-next';
import type { WorkspaceGuard } from '../../shared/api';
import type { PlanOccurrence } from '../../shared/plans';
import type { ScheduleEvent } from '../../shared/schedule';
import {
  shanghaiDayKey,
  timetableSectionCount,
  timetableWeek,
  type TimetableTerm,
} from '../../shared/timetable';
import { todaySelection } from '../../shared/today';
import ScheduleMeetingDetails from '../components/ScheduleMeetingDetails.vue';
import TaskEditor from '../components/TaskEditor.vue';
import TermSettingsDialog from '../components/schedule/TermSettingsDialog.vue';
import TodayList from '../components/today/TodayList.vue';
import TodaySummary from '../components/today/TodaySummary.vue';
import { useTodayEvents } from '../composables/useTodayEvents';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';

defineProps<{ libraryName?: string }>();
const store = useLibrary(),
  ui = useWorkspaceUI();
const { day, dateLabel, courseNames, overview, focus, columns } = useTodayEvents();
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
const draft = shallowRef<PlanOccurrence>();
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

      <TodaySummary :focus="focus" :overview="overview" @open="editing = $event" />
      <TodayList
        :columns="columns"
        :day="day"
        :course-names="courseNames"
        @open="editing = $event"
        @edit-assignment="draft = $event"
      />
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

header {
  display: flex;
  align-items: center;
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

.missing strong {
  color: color-mix(in srgb, var(--accent) 78%, var(--text));
}
.heading-block {
  min-width: 0;
  flex: 1;
}

.heading-block p {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@container (max-width:790px) {
  .today-body {
    padding: 20px 18px;
  }
}
@container (max-width:610px) {
  header {
    flex-wrap: wrap;
  }
  .heading-block {
    flex-basis: 100%;
  }
}
</style>
