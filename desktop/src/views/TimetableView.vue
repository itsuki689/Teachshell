<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId } from 'vue';
import { PanelRightClose, PanelRightOpen } from 'lucide-vue-next';
import { includesAssignment } from '../../shared/assignments';
import type { WorkspaceGuard } from '../../shared/api';
import {
  confirmSubmission,
  submissionHint,
  seriesSubmissionHint,
} from '../composables/assignment-submission';
import type { StudyTask } from '../../shared/model';
import type { TimetableOccurrence } from '../../shared/timetable';
import { scheduleClock, type ScheduleEvent } from '../../shared/schedule';
import type { MinuteRange } from '../../shared/schedule-drag';
import type { PlanOccurrence } from '../../shared/plans';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';
import { useScheduleCursor } from '../composables/useScheduleCursor';
import { useScheduleCalendar } from '../composables/useScheduleCalendar';
import { useWeekTimeline, type TimelineEvent } from '../composables/useWeekTimeline';
import { useWeekPointer } from '../composables/useWeekPointer';
import { useScheduleNavigation } from '../composables/useScheduleNavigation';
import ScheduleDatebar from '../components/schedule/ScheduleDatebar.vue';
import ScheduleOptions from '../components/schedule/ScheduleOptions.vue';
import ScheduleWeekGrid from '../components/schedule/ScheduleWeekGrid.vue';
import ScheduleAgenda from '../components/schedule/ScheduleAgenda.vue';
import ScheduleQuickAdd from '../components/ScheduleQuickAdd.vue';
import ScheduleMeetingDetails from '../components/ScheduleMeetingDetails.vue';
import PlanMonthCalendar from '../components/PlanMonthCalendar.vue';
import TaskEditor from '../components/TaskEditor.vue';
import Modal from '../components/Modal.vue';
import PlansView from './PlansView.vue';
defineProps<{ panel?: boolean; compact?: boolean }>();
const emit = defineEmits<{ website: [] }>();
const ui = useWorkspaceUI();
const store = useLibrary();
const api = window.teachshelf;
const calendar = useScheduleCalendar();
const { scheduleMode, selected, selectedDay, displayDay, filters, monthEvents } = calendar;
const optionsID = useId();
const weekCollapsed = ref(false);
const toggleLabel = computed(() => (weekCollapsed.value ? '展开计划面板' : '收起计划面板'));
const cursor = useScheduleCursor(),
  { today } = cursor;
const projection = useWeekTimeline(calendar);
const { sections, timelineDays } = projection;
const planListOpen = ref(store.planOrigin?.kind === 'list' && store.planOrigin.embedded),
  createMenu = ref(false);
if (store.planOrigin?.kind === 'week') {
  calendar.selectedDay.value = store.planOrigin.selectedDay;
  calendar.selectedEventID.value = store.planOrigin.eventID;
  store.planOrigin = undefined;
}
type PlanPreset = 'timed' | 'unscheduled' | 'linked' | 'empty' | 'allDay';
const creatingPlan = ref<{
  preset: PlanPreset;
  day: string;
  courseID?: string;
  start?: string;
  end?: string;
}>();
const editingOccurrence = ref<PlanOccurrence>(),
  editingTask = ref<StudyTask>();
const meetingDetails = ref<{
  termID: string;
  meetingID: string;
  occurrence?: TimetableOccurrence;
}>();
function openMeeting(meetingID: string, occurrence?: TimetableOccurrence, termID = selected.value) {
  meetingDetails.value = { termID, meetingID, occurrence };
}
function meetingChanged(day?: string) {
  meetingDetails.value = undefined;
  if (day) ui.day = day;
}
function createPlan(
  preset: PlanPreset,
  day = ui.day,
  courseID = filters.value.courseID,
  range?: MinuteRange,
) {
  createMenu.value = false;
  meetingDetails.value = undefined;
  creatingPlan.value = {
    preset,
    day,
    courseID,
    start: range && day + 'T' + scheduleClock(range.start) + ':00+08:00',
    end: range && day + 'T' + scheduleClock(range.end) + ':00+08:00',
  };
}
const pointer = useWeekPointer(calendar, projection, openMeeting, (day, range) =>
  createPlan('empty', day, filters.value.courseID, range),
);
const { quickPlan } = pointer;
const navigation = useScheduleNavigation(calendar, projection, pointer);
function editTimelineEvent(item: TimelineEvent) {
  if (item.virtualMeetingID) openMeeting(item.virtualMeetingID);
  else if (item.course) openMeeting(item.course.meeting.id, item.course);
  else editingOccurrence.value = item.plan;
}
function openEvent(event: ScheduleEvent) {
  if (event.plan) editingOccurrence.value = event.plan;
  else if (event.meeting && event.term)
    openMeeting(event.meeting.meeting.id, event.meeting, event.term.id);
}
const pendingDaySection = ref<'allDay' | 'deadlines'>();
const agenda = ref<InstanceType<typeof ScheduleAgenda>>();
function revealDaySection() {
  if (!pendingDaySection.value || !agenda.value) return;
  agenda.value.revealSection(pendingDaySection.value);
  pendingDaySection.value = undefined;
}
async function openBand(day: string, section: 'allDay' | 'deadlines') {
  pendingDaySection.value = section;
  await openDay(day);
  await nextTick();
  revealDaySection();
}
async function openDay(day: string) {
  ui.day = day;
  ui.setScheduleMode('agenda');
}
const statusOperation = shallowRef<{
  event: PlanOccurrence;
  action: 'complete' | 'reopen' | 'cancel';
  guard?: WorkspaceGuard;
  seriesHasAssignment: boolean;
}>();
const statusScope = ref<'all' | 'thisOccurrence' | 'thisAndFuture'>('all');
const confirmingSubmission = computed(() => {
  const op = statusOperation.value;
  return (
    op?.action === 'complete' &&
    (statusScope.value === 'all' ? op.seriesHasAssignment : op.event.task.kind === '作业')
  );
});
const statusTitle = computed(() =>
  statusOperation.value?.action === 'complete'
    ? confirmingSubmission.value
      ? '确认作业已提交？'
      : '完成计划'
    : statusOperation.value?.action === 'reopen'
      ? '恢复待完成'
      : '取消计划',
);
async function eventStatus(entry: ScheduleEvent, action: 'complete' | 'reopen' | 'cancel') {
  if (!entry.plan) return;
  const guard = store.workspaceGuard();
  if (!entry.plan.task.repeatRule && action !== 'cancel') {
    if (
      entry.plan.task.kind === '作业' &&
      action === 'complete' &&
      !(await confirmSubmission(entry.plan.task))
    )
      return;
    await store.change(
      () => api.setPlanStatus(entry.plan!.task.id, action, 'all', undefined, guard),
      '计划状态已更新',
    );
    return;
  }
  const parent = store.state.tasks.find((t) => t.id === entry.plan!.task.id);
  statusOperation.value = {
    event: entry.plan,
    action,
    guard,
    seriesHasAssignment: includesAssignment(parent ?? entry.plan.task),
  };
  statusScope.value = entry.plan.task.repeatRule ? 'thisOccurrence' : 'all';
}
async function applyStatus() {
  const op = statusOperation.value;
  if (!op) return;
  const value = await store.change(
    () =>
      api.setPlanStatus(
        op.event.task.id,
        op.action,
        statusScope.value,
        op.event.originalDate,
        op.guard,
      ),
    '计划状态已更新',
  );
  if (value) statusOperation.value = undefined;
}
</script>

<template>
  <section
    @wheel="navigation.scheduleWheel"
    class="workspace timetable-workspace schedule-workspace"
    :class="{ 'options-collapsed': scheduleMode === 'week' && weekCollapsed }"
    :data-view="scheduleMode"
    :data-day="displayDay"
    :data-selected-day="selectedDay ?? ''"
  >
    <Modal
      v-if="planListOpen"
      title="计划列表"
      :width="900"
      class="schedule-plan-list"
      @close="planListOpen = false"
    >
      <PlansView embedded @close="planListOpen = false" />
    </Modal>
    <ScheduleQuickAdd v-if="quickPlan" v-bind="quickPlan" @close="quickPlan = undefined" />

    <ScheduleOptions
      :id="optionsID"
      :panel="panel"
      :compact="compact"
      :inert="planListOpen"
      :calendar="calendar"
      :pointer="pointer"
      :sections="sections"
      :missing-times="timelineDays.some((d) => d.withoutTime.length)"
      @website="emit('website')"
      @list="planListOpen = true"
      @meeting="openMeeting"
      @edit-plan="editingOccurrence = $event"
      @edit-task="editingTask = $event"
      @open="openEvent"
      @status="eventStatus"
    />
    <TaskEditor v-if="editingTask" :task="editingTask" @close="editingTask = undefined" />
    <TaskEditor
      v-if="creatingPlan"
      :initial-date="creatingPlan.day"
      :initial-course-i-d="creatingPlan.courseID"
      :initial-preset="creatingPlan.preset"
      :initial-start="creatingPlan.start"
      :initial-end="creatingPlan.end"
      @close="creatingPlan = undefined"
    />
    <TaskEditor
      v-if="editingOccurrence"
      :task="store.state.tasks.find((t) => t.id === editingOccurrence!.task.id)"
      :occurrence="editingOccurrence"
      @close="editingOccurrence = undefined"
    />
    <ScheduleDatebar
      :inert="planListOpen"
      :calendar="calendar"
      :navigation="navigation"
      v-model:menu="createMenu"
      @create="createPlan"
    >
      <button
        v-if="!panel && scheduleMode === 'week'"
        class="icon-button"
        :aria-controls="optionsID"
        :aria-expanded="!weekCollapsed"
        :aria-label="toggleLabel"
        :title="toggleLabel"
        @click="weekCollapsed = !weekCollapsed"
      >
        <PanelRightOpen v-if="weekCollapsed" :size="17" />
        <PanelRightClose v-else :size="17" />
      </button>
    </ScheduleDatebar>
    <Transition name="schedule-mode" mode="out-in" @after-enter="revealDaySection">
      <PlanMonthCalendar
        v-if="scheduleMode === 'month'"
        :inert="planListOpen"
        v-model:day="ui.day"
        :today="today"
        :events="monthEvents"
        @open-day="openDay"
      />
      <ScheduleAgenda
        v-else-if="scheduleMode === 'agenda'"
        key="agenda"
        ref="agenda"
        :inert="planListOpen"
        :calendar="calendar"
        :cursor-state="cursor"
        @open="openEvent"
        @status="eventStatus"
      />
      <ScheduleWeekGrid
        v-else
        key="week"
        :inert="planListOpen"
        :calendar="calendar"
        :projection="projection"
        :pointer="pointer"
        :navigation="navigation"
        :cursor-state="cursor"
        @band="openBand"
        @create="(day) => createPlan('empty', day)"
        @edit="editTimelineEvent"
      />
    </Transition>
    <ScheduleMeetingDetails
      v-if="meetingDetails"
      :term-i-d="meetingDetails.termID"
      :meeting-i-d="meetingDetails.meetingID"
      :occurrence="meetingDetails.occurrence"
      :selected-date="ui.day"
      :title="scheduleMode === 'month' ? '月历课程' : '课程详情'"
      @close="meetingDetails = undefined"
      @changed="meetingChanged"
      @linked-plan="(id, day) => createPlan('linked', day, id)"
      @open-week="
        (id) => {
          selected = id;
          meetingDetails = undefined;
          ui.setScheduleMode('week');
        }
      "
    />
    <Modal v-if="statusOperation" :title="statusTitle" @close="statusOperation = undefined"
      ><div class="form-stack">
        <p>{{ statusOperation.event.task.title }}</p>
        <p v-if="confirmingSubmission" class="field-note">
          {{ statusScope === 'all' ? seriesSubmissionHint : submissionHint }}
        </p>
        <label
          >作用范围<select v-choice v-model="statusScope" aria-label="作用范围">
            <option v-if="statusOperation.event.task.repeatRule" value="thisOccurrence">
              仅本次
            </option>
            <option
              v-if="statusOperation.event.task.repeatRule && statusOperation.action === 'cancel'"
              value="thisAndFuture"
            >
              本次及以后
            </option>
            <option value="all">整组计划</option>
          </select></label
        >
        <div class="dialog-actions">
          <button @click="statusOperation = undefined">取消</button
          ><button class="primary" :disabled="!!store.busy" @click="applyStatus">
            {{
              statusOperation.action === 'complete'
                ? confirmingSubmission
                  ? '确认已提交'
                  : '确认完成'
                : statusOperation.action === 'cancel'
                  ? '确认取消'
                  : '恢复待完成'
            }}
          </button>
        </div>
      </div></Modal
    >
  </section>
</template>

<style scoped>
/* Match ScheduleWorkspace and ScheduleWeekMetrics: a quiet inspector and one
   bounded week canvas with separate time and teaching-period columns. */
.schedule-workspace {
  --schedule-label-width: 112px;
  --schedule-time-width: 54px;
  --schedule-grid-line: color-mix(in srgb, var(--text) 8%, transparent);
}
.schedule-workspace.options-collapsed {
  grid-template-columns: minmax(0, 1fr);
}
.options-collapsed > :deep(.schedule-options) {
  display: none;
}
.schedule-plan-list :deep(.modal-body) {
  padding: 0;
  overflow: hidden;
}
.schedule-mode-enter-active,
.schedule-mode-leave-active {
  transition:
    opacity 0.11s ease-in-out,
    transform 0.11s ease-in-out;
}
.schedule-mode-enter-from {
  opacity: 0;
  transform: translateY(6px);
}
.schedule-mode-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
@media (prefers-reduced-motion: reduce) {
  .schedule-mode-enter-active,
  .schedule-mode-leave-active {
    transition: none;
  }
  .schedule-mode-enter-from,
  .schedule-mode-leave-to {
    transform: none;
  }
}
</style>
