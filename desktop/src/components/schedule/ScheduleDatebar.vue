<script setup lang="ts">
import { ref } from 'vue';
import {
  CalendarDays,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
} from 'lucide-vue-next';
import type { ScheduleCalendar } from '../../composables/useScheduleCalendar';
import type { ScheduleNavigation } from '../../composables/useScheduleNavigation';
import { useWorkspaceUI } from '../../stores/workspace-ui';
import Modal from '../Modal.vue';
import { swiftNow } from '../../../shared/model';
import { shanghaiDayKey } from '../../../shared/timetable';
defineOptions({ inheritAttrs: false });
const props = defineProps<{ calendar: ScheduleCalendar; navigation: ScheduleNavigation }>();
const emit = defineEmits<{ create: [preset: 'timed' | 'empty' | 'allDay'] }>();
const createMenu = defineModel<boolean>('menu', { required: true });
const createMenuPosition = ref({ top: '0px', left: '0px' });
const { selectDay, term, scheduleMode, undatedWeek, week, academicWeek, dateTitle } =
  props.calendar;
const { shiftDate, capturingWeek, copyWeek } = props.navigation;
const ui = useWorkspaceUI();
const datePickerOpen = ref(false),
  dateDraft = ref(ui.day);
</script>

<template>
  <div v-bind="$attrs" class="schedule-datebar">
    <button
      class="icon-button"
      :aria-label="
        scheduleMode === 'month' ? '上个月' : scheduleMode === 'agenda' ? '上一天' : '上一周'
      "
      :disabled="undatedWeek && week <= 1"
      @click="shiftDate(-1)"
    >
      <ChevronLeft :size="17" />
    </button>
    <select
      v-if="scheduleMode === 'week' && term"
      v-choice
      class="academic-week-select"
      aria-label="课表周次"
      :value="academicWeek != null || undatedWeek ? week : ''"
      @change="week = Number(($event.target as HTMLSelectElement).value)"
    >
      <option v-if="academicWeek == null && !undatedWeek" value="" disabled>学期外</option>
      <option v-for="n in term.weekCount" :key="n" :value="n">第 {{ n }} 周</option>
    </select>
    <strong v-if="!undatedWeek" class="schedule-date-title">{{ dateTitle }}</strong>
    <button
      class="icon-button"
      :aria-label="
        scheduleMode === 'month' ? '下个月' : scheduleMode === 'agenda' ? '下一天' : '下一周'
      "
      :disabled="undatedWeek && week >= (term?.weekCount ?? 1)"
      @click="shiftDate(1)"
    >
      <ChevronRight :size="17" />
    </button>
    <span class="spacer" /><button
      class="icon-button"
      aria-label="拍摄课表并复制 PNG"
      title="复制当前周为 PNG，不含右侧计划栏"
      :disabled="scheduleMode !== 'week' || capturingWeek"
      @click="copyWeek"
    >
      <Camera :size="17" />
    </button>
    <div class="schedule-create">
      <button aria-label="新建计划" @click="emit('create', 'timed')">
        <Plus :size="16" /><span class="create-label">新建计划</span>
      </button>
      <div class="create-options" @keydown.esc.stop="createMenu = false">
        <button
          class="icon-button"
          aria-label="更多新建计划方式"
          :aria-expanded="createMenu"
          aria-haspopup="menu"
          @click="
            createMenu = !createMenu;
            createMenuPosition = {
              top: ($event.currentTarget as HTMLElement).getBoundingClientRect().bottom + 6 + 'px',
              left:
                Math.max(
                  8,
                  ($event.currentTarget as HTMLElement).getBoundingClientRect().right - 180,
                ) + 'px',
            };
          "
        >
          <ChevronDown :size="16" /></button
        ><template v-if="createMenu"
          ><div class="create-dismiss" @click="createMenu = false" />
          <div class="create-menu" role="menu" :style="createMenuPosition">
            <button role="menuitem" @click="emit('create', 'empty')">预留空档</button
            ><button role="menuitem" @click="emit('create', 'allDay')">添加全天安排</button>
          </div></template
        >
      </div>
    </div>
    <button :disabled="undatedWeek" @click="selectDay(shanghaiDayKey(swiftNow()))">
      {{ scheduleMode === 'week' ? '本周' : '今天' }}
    </button>
    <button
      class="icon-button"
      aria-label="跳转到日期"
      title="跳转到日期"
      :disabled="undatedWeek"
      @click="
        dateDraft = ui.day;
        datePickerOpen = true;
      "
    >
      <CalendarDays :size="17" />
    </button>
    <slot />
  </div>
  <Modal v-if="datePickerOpen" title="跳转到日期" :width="320" @close="datePickerOpen = false">
    <form
      class="form-stack"
      @submit.prevent="
        selectDay(dateDraft);
        datePickerOpen = false;
      "
    >
      <label>日期<input v-model="dateDraft" type="date" required aria-label="跳转日期" /></label>
      <div class="dialog-actions">
        <button type="button" @click="datePickerOpen = false">取消</button
        ><button class="primary">跳转</button>
      </div>
    </form>
  </Modal>
</template>

<style scoped>
.schedule-create {
  display: flex;
  gap: 4px;
}
.schedule-create > button {
  flex: 1;
  min-width: 0;
}
.create-options {
  position: relative;
}
.create-options > button {
  height: 100%;
}
.create-dismiss {
  position: fixed;
  inset: 0;
  z-index: 30;
}
.create-menu {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 0;
  z-index: 31;
  min-width: 170px;
  padding: 5px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface);
  box-shadow: 0 8px 24px #0002;
}
.create-menu button {
  border-radius: 5px;
  display: block;
  width: 100%;
  min-height: 28px;
  padding: 4px 8px;
  text-align: left;
  border: 0;
  color: var(--text);
  background: transparent;
  font-size: 12px;
}
.create-menu button:hover {
  background: var(--surface-hover);
}
.schedule-workspace .schedule-datebar {
  background: var(--bg);
  color: var(--accent);
  gap: 7px;
}
.schedule-date-title {
  font-variant-numeric: tabular-nums;
  flex-shrink: 1;
}
@media (max-width: 1150px) {
  .schedule-workspace .schedule-datebar {
    gap: 4px;
    padding-inline: 8px;
  }
  .schedule-workspace .schedule-datebar input:is([type='date'], [type='month']) {
    width: 112px;
  }
}
.schedule-workspace .academic-week-select {
  width: 100px;
  min-width: 84px;
  flex: none;
  font-size: 12px;
  min-height: 28px;
  background-color: var(--bg);
}
.schedule-workspace .schedule-datebar .schedule-create {
  display: flex;
  flex: none;
  gap: 0;
  margin: 0;
  padding: 0;
  border: 0;
  position: static;
  background: transparent;
}
.schedule-workspace .schedule-datebar :is(.schedule-create, .create-options) > button {
  width: auto;
  min-height: 28px;
  padding: 4px 8px;
  border-radius: 6px;
  color: var(--accent-on-surface);
  background: var(--surface);
}
.schedule-workspace .schedule-datebar .create-options > button {
  width: 22px;
  min-width: 22px;
  padding: 2px;
}
.schedule-datebar .create-menu {
  position: fixed;
  bottom: auto;
  right: auto;
  width: 180px;
}
@media (max-width: 1150px) {
  .schedule-create .create-label {
    display: none;
  }
}
</style>
