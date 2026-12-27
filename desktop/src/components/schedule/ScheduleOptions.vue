<script setup lang="ts">
import { ref, toRaw } from 'vue';
import {
  List,
  Clock,
  Globe,
  CalendarArrowDown,
  Settings2,
  SlidersHorizontal,
  Undo2,
} from 'lucide-vue-next';
import type { ScheduleCalendar } from '../../composables/useScheduleCalendar';
import type { WeekPointer } from '../../composables/useWeekPointer';
import type { WorkspaceGuard } from '../../../shared/api';
import { useLibrary } from '../../stores/library';
import { useWorkspaceUI } from '../../stores/workspace-ui';
import {
  shanghaiDayKey,
  type TimetableTerm,
  type TimetableOccurrence,
} from '../../../shared/timetable';
import { readPlan, type PlanOccurrence } from '../../../shared/plans';
import type { StudyTask } from '../../../shared/model';
import type { ScheduleEvent } from '../../../shared/schedule';
import ScheduleEventRows from '../ScheduleEventRows.vue';
import ScheduleCursorEditor from '../ScheduleCursorEditor.vue';
import ScheduleEventInspector from './ScheduleEventInspector.vue';
import TermSettingsDialog from './TermSettingsDialog.vue';
import MoveMeetingDialog from './MoveMeetingDialog.vue';
defineOptions({ inheritAttrs: false });
const props = defineProps<{
  panel?: boolean;
  compact?: boolean;
  calendar: ScheduleCalendar;
  pointer: WeekPointer;
  sections: number;
  missingTimes: boolean;
}>();
const optionsOpen = ref(false);
const emit = defineEmits<{
  website: [];
  list: [];
  open: [event: ScheduleEvent];
  status: [entry: ScheduleEvent, action: 'complete' | 'cancel' | 'reopen'];
  meeting: [id: string, occurrence?: TimetableOccurrence];
  editTask: [task: StudyTask];
  editPlan: [plan: PlanOccurrence];
}>();
const {
  term,
  terms,
  courses,
  selected,
  filters,
  scheduleMode,
  academicWeek,
  hasDaySelection,
  selectedLabel,
  selectedEvents,
  undatedWeek,
  freeMeetings,
  loosePlans,
} = props.calendar;
const { fixedEditing, undoTimetable, toggleQuickPlans } = props.pointer;
const store = useLibrary();
const ui = useWorkspaceUI();
const api = window.teachshelf;
const cursorEditing = ref(false);
const settingsDraft = ref<{ term: TimetableTerm; sections: number; expected: WorkspaceGuard }>();
const moving = ref<{
  term: TimetableTerm;
  occurrence: TimetableOccurrence;
  expected: WorkspaceGuard;
}>();
function openSettings() {
  const expected = store.workspaceGuard();
  if (term.value && expected)
    settingsDraft.value = { term: term.value, sections: props.sections, expected };
}
function openMove(occurrence: TimetableOccurrence) {
  const expected = store.workspaceGuard();
  if (term.value && expected) moving.value = { term: term.value, occurrence, expected };
}
async function undoPlan() {
  const expected = store.workspaceGuard();
  if (expected) await store.change(() => api.undoPlanChange(expected), '已撤销上次计划修改');
}
async function importJSON() {
  const result = await store.importTimetable();
  if (result) {
    store.accept(result.snapshot);
    selected.value = result.summary.termID;
    store.status = `已导入 ${result.summary.meetingsImported} 个上课时段，新建 ${result.summary.coursesCreated} 门课程`;
    if (term.value?.weekOneMonday == null) openSettings();
  }
}
async function restoreMove(id: string) {
  const t = term.value,
    expected = store.workspaceGuard();
  if (!t) return;
  const move = t.reschedules.find((r) => r.id === id);
  if (!move) return;
  if (
    await store.confirm(
      '还原这次调课？',
      `${move.meeting.title} 将恢复为 ${shanghaiDayKey(move.originalDate)} 的原始安排。`,
      '还原调课',
    )
  ) {
    if (!store.isCurrentGuard(expected)) {
      store.error = '资料库已变化，请重新确认还原。';
      return;
    }
    const value = await store.change(
      () => api.restoreTimetableMove(t.id, id, expected),
      '本次调课已还原',
    );
    if (value) ui.day = shanghaiDayKey(move.originalDate);
  }
}
</script>

<template>
  <aside
    v-bind="$attrs"
    class="schedule-options"
    :aria-label="panel ? '课表选项与当天安排' : '计划选项与当天安排'"
  >
    <div class="schedule-options-heading">
      <header class="workspace-header">
        <div v-if="!panel" class="heading-block">
          <h1>计划</h1>
        </div>
        <div class="toolbar-controls">
          <button
            v-if="compact"
            title="课表选项与当天安排"
            aria-label="课表选项与当天安排"
            :aria-expanded="optionsOpen"
            @click="optionsOpen = !optionsOpen"
          >
            <SlidersHorizontal :size="16" />
          </button>
          <button
            class="icon-button"
            title="当前时间游标"
            aria-label="当前时间游标设置"
            @click="cursorEditing = true"
          >
            <Clock :size="17" />
          </button>
          <button title="计划列表" aria-label="计划列表视图" @click="emit('list')">
            <List :size="15" /></button
          ><button title="网站读取" aria-label="网站读取" @click="emit('website')">
            <Globe :size="15" /></button
          ><button
            title="导入课表 JSON"
            aria-label="导入课表 JSON"
            class="primary"
            @click="importJSON"
          >
            <CalendarArrowDown :size="16" />
          </button>
          <button v-if="term" title="学期与作息设置" aria-label="学期设置" @click="openSettings">
            <Settings2 :size="16" /><span class="visually-hidden">学期设置</span>
          </button>
        </div>
      </header>
      <div class="schedule-view-switch segmented" role="group" aria-label="计划视图">
        <button
          :class="{ active: scheduleMode === 'month' }"
          :aria-pressed="scheduleMode === 'month'"
          aria-label="计划月历视图"
          @click="ui.setScheduleMode('month')"
        >
          月
        </button>
        <button
          :class="{ active: scheduleMode === 'week' }"
          :aria-pressed="scheduleMode === 'week'"
          aria-label="查看课表"
          @click="ui.setScheduleMode('week')"
        >
          周
        </button>
        <button
          :class="{ active: scheduleMode === 'agenda' }"
          :aria-pressed="scheduleMode === 'agenda'"
          aria-label="计划日程视图"
          @click="ui.setScheduleMode('agenda')"
        >
          日
        </button>
      </div>
    </div>
    <div v-show="!compact || optionsOpen" class="schedule-options-scroll">
      <div class="filter-bar schedule-filters">
        <select v-choice v-model="selected" aria-label="课表学期" :disabled="!terms.length">
          <option v-if="scheduleMode !== 'week' || !terms.length" value="">全部学期</option>
          <option v-for="t in terms" :key="t.id" :value="t.id">{{ t.name }}</option>
        </select>
        <select v-choice v-model="filters.courseID" aria-label="计划课程筛选">
          <option value="">全部课程</option>
          <option v-for="c in courses" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
        <select v-choice v-model="filters.filter" aria-label="计划状态筛选">
          <option value="active">全部计划</option>
          <option value="pending">待完成</option>
          <option value="unscheduled">待安排</option>
          <option value="completed">已完成</option>
          <option value="cancelled">已取消</option>
        </select>
        <input v-model="filters.query" aria-label="搜索计划" placeholder="搜索计划与课程" />
        <div class="schedule-kind-toggles">
          <label class="check-label"
            ><input type="checkbox" v-model="filters.showsFixed" />固定</label
          ><label class="check-label"
            ><input type="checkbox" v-model="filters.showsActivities" />活动</label
          >
        </div>
      </div>
      <template v-if="scheduleMode === 'week'">
        <div class="schedule-adjustments">
          <label class="schedule-switch">
            <span>编辑固定计划</span>
            <input
              type="checkbox"
              aria-label="编辑固定课程与计划"
              v-model="fixedEditing"
              :disabled="!filters.showsFixed"
            />
          </label>
          <label class="schedule-switch quick-plan-toggle">
            <span>允许快捷计划</span>
            <input
              type="checkbox"
              aria-label="允许快捷添加计划"
              :checked="store.state.allowQuickPlans !== false"
              :disabled="!!store.busy"
              @change="toggleQuickPlans"
            />
          </label>
        </div>
        <ScheduleEventInspector
          :calendar="calendar"
          :pointer="pointer"
          @edit-plan="emit('editPlan', $event)"
          @meeting="(id, occurrence) => emit('meeting', id, occurrence)"
          @move="openMove"
          @restore="restoreMove"
        />
        <p v-if="missingTimes" class="schedule-notice">
          部分课程缺少节次时间，可在学期设置中补充。
        </p>
      </template>
      <p v-if="term && term.weekOneMonday == null" class="schedule-notice">
        此学期尚未设置开学日期。周视图按周次显示课程，设置日期后再与活动计划对应。
      </p>
      <p
        v-else-if="scheduleMode === 'week' && term && academicWeek == null"
        class="schedule-notice"
      >
        当前日期在学期之外，活动计划仍可正常安排。
      </p>
      <p v-if="scheduleMode === 'month'" class="schedule-notice">
        默认显示 DDL，其他安排可在详情中加入月历。
      </p>
      <button
        v-if="store.snapshot?.canUndoTimetable"
        class="undo-timetable"
        :disabled="!!store.busy"
        @click="undoTimetable"
      >
        <Undo2 :size="14" />撤销上次课表修改
      </button>
      <button
        v-if="store.snapshot?.canUndoPlan"
        class="undo-timetable"
        :disabled="!!store.busy"
        @click="undoPlan"
      >
        <Undo2 :size="14" />撤销计划修改
      </button>
      <div
        class="selected-day-plans"
        role="complementary"
        :aria-label="hasDaySelection ? '选中日期安排' : '计划概览'"
      >
        <strong v-if="hasDaySelection">{{ selectedLabel }}</strong>
        <p v-else class="muted small">
          {{ undatedWeek ? '设置开学日期后可查看当天安排。' : '选择日期查看安排。' }}
        </p>
        <ScheduleEventRows
          v-if="hasDaySelection"
          :events="selectedEvents"
          compact
          :month="scheduleMode === 'month'"
          :busy="!!store.busy"
          @status="(event, action) => emit('status', event, action)"
          @open="emit('open', $event)"
        />
        <p v-if="hasDaySelection && !selectedEvents.length" class="muted small">
          {{ scheduleMode === 'month' ? '这一天没有月历条目。' : '这一天没有安排。' }}
        </p>
        <template v-if="freeMeetings.length"
          ><h3>未定时课程</h3>
          <button
            v-for="meeting in freeMeetings"
            :key="meeting.id"
            class="loose-plan"
            :aria-label="'查看未定时课程 ' + meeting.title"
            @click="emit('meeting', meeting.id)"
          >
            <strong>{{ meeting.title }}</strong
            ><small>{{ meeting.teacher }} · 自由时间</small>
          </button></template
        >
        <template v-if="loosePlans.length"
          ><h3>{{ filters.filter === 'active' ? '待安排' : '筛选计划' }}</h3>
          <button
            v-for="task in loosePlans"
            :key="task.id"
            class="loose-plan"
            @click="emit('editTask', task)"
          >
            <strong>{{ task.title }}</strong
            ><small>{{
              task.cancelledAt
                ? '含已取消的安排'
                : task.completedAt
                  ? '已完成'
                  : readPlan(toRaw(task)).hasExecutionTime
                    ? '查看计划详情'
                    : '尚未安排时间'
            }}</small>
          </button></template
        >
      </div>
      <details
        v-if="
          scheduleMode === 'week' && term && (term.reschedules.length || term.cancellations.length)
        "
        class="timetable-history"
      >
        <summary>调课与停课记录</summary>
        <template v-if="term.reschedules.length"
          ><h3>调课记录</h3>
          <div v-for="r in term.reschedules" :key="r.id" class="cancel-row">
            <span
              >{{ shanghaiDayKey(r.originalDate) }} → {{ shanghaiDayKey(r.date) }} ·
              {{ r.meeting.title }}</span
            ><button @click="restoreMove(r.id)">还原调课</button>
          </div></template
        ><template v-if="term.cancellations.length"
          ><h3>停课记录</h3>
          <div v-for="c in term.cancellations" :key="c.id" class="cancel-row">
            <span
              >{{ shanghaiDayKey(c.date) }} · {{ c.title }}
              <span class="muted">{{ c.reason }}</span></span
            ><button
              @click="
                store.change(() => api.restoreTimetableClass(term!.id, c.id), '已恢复本次课程')
              "
            >
              恢复课程
            </button>
          </div></template
        >
      </details>
    </div>
  </aside>
  <ScheduleCursorEditor v-if="cursorEditing" @close="cursorEditing = false" />
  <TermSettingsDialog
    v-if="settingsDraft"
    v-bind="settingsDraft"
    @close="settingsDraft = undefined"
  />
  <MoveMeetingDialog v-if="moving" v-bind="moving" @close="moving = undefined" />
</template>

<style scoped src="./schedule-options.css"></style>
