<script setup lang="ts">
import { computed, reactive } from 'vue';
import {
  meetingTimeRange,
  shanghaiDayKey,
  timetableWeek,
  type TimetableOccurrence,
  type TimetableTerm,
} from '../../../shared/timetable';
import { useLibrary } from '../../stores/library';
import { useWorkspaceUI } from '../../stores/workspace-ui';
import type { WorkspaceGuard } from '../../../shared/api';
import Modal from '../Modal.vue';
import { scheduleClock as clock } from '../../../shared/schedule';
const props = defineProps<{
  occurrence: TimetableOccurrence;
  term: TimetableTerm;
  expected: WorkspaceGuard;
}>();
const emit = defineEmits<{ close: [] }>();
const store = useLibrary();
const api = window.teachshelf;
const ui = useWorkspaceUI();
const { occurrence: item, term: t, expected } = props;
const range = meetingTimeRange(item.meeting, t.sectionTimes);
const moveForm = reactive({
  date: shanghaiDayKey(item.date),
  startSection: item.meeting.startSection,
  sectionCount: item.meeting.sectionCount,
  classroom: item.meeting.classroom,
  customTime: item.meeting.startMinuteOverride != null || item.meeting.endMinuteOverride != null,
  start: range ? clock(range.start) : '',
  end: range ? clock(range.end) : '',
});
const moveValidation = computed(() => {
  if (!moveForm.date || timetableWeek(t, moveForm.date + 'T00:00:00+08:00') === undefined)
    return '目标日期须在已设置的学期范围内。';
  if (
    !Number.isInteger(moveForm.startSection) ||
    !Number.isInteger(moveForm.sectionCount) ||
    moveForm.startSection < 1 ||
    moveForm.sectionCount < 1 ||
    moveForm.startSection + moveForm.sectionCount - 1 > 30
  )
    return '课程节次须在第 1–30 节内。';
  if (moveForm.customTime && (!moveForm.start || !moveForm.end || moveForm.end <= moveForm.start))
    return '请填写完整的开始和结束时间，结束须晚于开始。';
  return '';
});
async function saveMove() {
  if (moveValidation.value) return;
  if (!store.isCurrentGuard(expected)) {
    store.error = '资料库已变化，请关闭并重新打开调整窗口。';
    return;
  }
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const value = await store.change(
    () =>
      api.rescheduleTimetableClass(
        t.id,
        item.meeting.id,
        item.originalDate,
        {
          date: moveForm.date + 'T00:00:00+08:00',
          startSection: moveForm.startSection,
          sectionCount: moveForm.sectionCount,
          classroom: moveForm.classroom,
          ...(moveForm.customTime
            ? { startMinute: minutes(moveForm.start), endMinute: minutes(moveForm.end) }
            : {}),
        },
        { ...expected },
      ),
    '本次课程已调整',
  );
  if (value) {
    ui.day = moveForm.date;
    emit('close');
  }
}
</script>

<template>
  <Modal title="调整本次课程" @close="emit('close')"
    ><form class="form-stack" @submit.prevent="saveMove">
      <h3>{{ item.meeting.title }}</h3>
      <p class="muted">
        原定 {{ shanghaiDayKey(item.originalDate) }}。仅调整这一次，其他周次保留。
      </p>
      <label>调至日期（北京时间）<input type="date" v-model="moveForm.date" required /></label>
      <div class="form-row">
        <label
          >起始节次<input
            type="number"
            v-model.number="moveForm.startSection"
            min="1"
            max="30"
            required /></label
        ><label
          >持续节数<input
            type="number"
            v-model.number="moveForm.sectionCount"
            min="1"
            :max="31 - moveForm.startSection"
            required
        /></label>
      </div>
      <label>教室<input v-model="moveForm.classroom" maxlength="500" /></label
      ><label class="check-label"
        ><input type="checkbox" v-model="moveForm.customTime" />使用自定义时间</label
      >
      <div v-if="moveForm.customTime" class="form-row">
        <label>上课时间<input type="time" v-model="moveForm.start" required /></label
        ><label>下课时间<input type="time" v-model="moveForm.end" required /></label>
      </div>
      <p v-else class="field-note">按学期节次设置显示上课时间。</p>
      <p v-if="moveValidation" class="warning-banner">{{ moveValidation }}</p>
      <div class="dialog-actions">
        <span class="spacer" /><button type="button" @click="emit('close')">取消</button
        ><button class="primary" :disabled="!!store.busy || !!moveValidation">保存本次调整</button>
      </div>
    </form></Modal
  >
</template>
