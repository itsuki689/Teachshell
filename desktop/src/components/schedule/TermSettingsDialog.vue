<script setup lang="ts">
import { computed, ref } from 'vue';
import { swiftNow } from '../../../shared/model';
import {
  inferWeekOneMonday,
  shanghaiDayKey,
  timetableWeek,
  undergraduateSectionTimes,
  type TimetableTerm,
} from '../../../shared/timetable';
import { useLibrary } from '../../stores/library';
import type { WorkspaceGuard } from '../../../shared/api';
import Modal from '../Modal.vue';
import { scheduleClock as clock } from '../../../shared/schedule';
const props = defineProps<{ term: TimetableTerm; sections: number; expected: WorkspaceGuard }>();
const emit = defineEmits<{ close: [] }>();
const store = useLibrary();
const api = window.teachshelf;
const { term: t, expected } = props;
const referenceDate = ref(shanghaiDayKey(swiftNow()));
const referenceWeek = ref(timetableWeek(t, swiftNow()) ?? 1);
const monday = ref(t.weekOneMonday == null ? '' : shanghaiDayKey(t.weekOneMonday));
const weekCount = ref(t.weekCount);
const endDate = ref(t.endDate == null ? '' : shanghaiDayKey(t.endDate));
// Keep saved and moved sections even when no ordinary meeting uses them.
const times = ref(
  Array.from({ length: props.sections }, (_, i) => {
    const existing = t.sectionTimes.find((s) => s.section === i + 1);
    return {
      section: i + 1,
      start: existing ? clock(existing.startMinute) : '',
      end: existing ? clock(existing.endMinute) : '',
    };
  }),
);
const inferredMonday = computed(() => {
  const value = inferWeekOneMonday(referenceDate.value + 'T00:00:00+08:00', referenceWeek.value);
  return value === undefined ? '' : shanghaiDayKey(value);
});
function applyUndergraduateTimes() {
  for (const row of times.value) {
    const time = undergraduateSectionTimes.find((time) => time.section === row.section);
    if (time) {
      row.start = clock(time.startMinute);
      row.end = clock(time.endMinute);
    }
  }
}
async function removeTerm() {
  if (!store.isCurrentGuard(expected)) {
    store.error = '资料库已变化，请重新打开学期设置。';
    return;
  }
  if (
    !(await store.confirm(
      '移除「' + t.name + '」的课表？',
      '仅移除上课时段与学期设置。课程、资料和计划会保留；可重新导入课表。',
      '移除课表',
    ))
  )
    return;
  const result = await store.change(
    () => api.deleteTimetableTerm(t.id, { ...expected }),
    '已移除课表，课程与资料已保留',
  );
  if (result) emit('close');
}
async function save() {
  if (!store.isCurrentGuard(expected)) throw new Error('资料库已变化，请重新打开学期设置。');
  const sections = times.value
    .filter((t) => t.start || t.end)
    .map((t) => {
      if (!t.start || !t.end) throw new Error('每个节次需同时填写开始和结束时间');
      const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
      return { section: t.section, startMinute: minutes(t.start), endMinute: minutes(t.end) };
    });
  const result = await store.change(
    () =>
      api.saveTimetableSettings(
        t.id,
        {
          weekOneMonday: monday.value ? monday.value + 'T00:00:00+08:00' : null,
          weekCount: weekCount.value,
          endDate: endDate.value ? endDate.value + 'T00:00:00+08:00' : null,
          sectionTimes: sections,
        },
        { ...expected },
      ),
    '学期设置已保存',
  );
  if (result) emit('close');
}
</script>

<template>
  <Modal title="学期设置" @close="emit('close')"
    ><form class="form-stack" @submit.prevent="store.run(save)">
      <label>第一周周一（北京时间）<input type="date" v-model="monday" /></label>
      <p class="field-note">留空时课表仅按周次展示，设置日期后与日历中的活动计划对应。</p>
      <details>
        <summary>按已知日期和周次推算</summary>
        <div class="form-stack reference-date">
          <label>参考日期<input type="date" v-model="referenceDate" /></label>
          <label
            >参考周次<input type="number" min="1" max="60" v-model.number="referenceWeek"
          /></label>
          <p v-if="inferredMonday" class="field-note">第 1 周周一：{{ inferredMonday }}</p>
          <button type="button" :disabled="!inferredMonday" @click="monday = inferredMonday">
            应用推算日期
          </button>
        </div>
      </details>
      <div class="form-row">
        <label
          >学期周数<input
            v-model.number="weekCount"
            type="number"
            min="1"
            max="60"
            required /></label
        ><label>结束日期（可选）<input v-model="endDate" type="date" /></label>
      </div>
      <p class="field-note">节次时间请依据本学期学校安排填写。留空时仍按节次展示。</p>
      <div class="section-time-actions">
        <strong>每节课的时间</strong>
        <button type="button" @click="applyUndergraduateTimes">填入本科作息</button>
        <button
          type="button"
          aria-label="清空作息"
          @click="
            times.forEach((row) => {
              row.start = '';
              row.end = '';
            })
          "
        >
          清空
        </button>
      </div>
      <div class="section-times">
        <div v-for="s in times" :key="s.section">
          <span>第 {{ s.section }} 节</span
          ><input type="time" v-model="s.start" :aria-label="`第${s.section}节开始时间`" /><span
            >至</span
          ><input type="time" v-model="s.end" :aria-label="`第${s.section}节结束时间`" />
        </div>
      </div>
      <button
        type="button"
        :disabled="times.length >= 30"
        @click="times.push({ section: times.length + 1, start: '', end: '' })"
      >
        添加节次
      </button>
      <div class="dialog-actions">
        <button type="button" class="danger-text" :disabled="!!store.busy" @click="removeTerm">
          移除此课表…
        </button>
        <span class="spacer" /><button type="button" @click="emit('close')">取消</button
        ><button class="primary" :disabled="!!store.busy">保存学期设置</button>
      </div>
    </form></Modal
  >
</template>

<style scoped>
.section-times {
  max-height: 220px;
  overflow: auto;
}
.section-times > div {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 7px 0;
  font-size: 12px;
}
.section-times input {
  max-width: 135px;
}
.section-time-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.section-time-actions {
  flex-wrap: wrap;
}
.section-time-actions strong {
  flex: 1;
}
.reference-date {
  padding-top: 12px;
}
</style>
