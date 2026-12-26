<script setup lang="ts">
import { computed, reactive, ref, toRaw } from 'vue';
import {
  dateMs,
  MAX_DEADLINE_REMINDER_MINUTES,
  SWIFT_EPOCH_MS,
  swiftNow,
} from '../../shared/model';
import type { StudyTask, SwiftDate } from '../../shared/model';
import { addPlanDays, planSnapshot, readPlan } from '../../shared/plans';
import type { PlanEditScope, PlanOccurrence, PlanRepeatRule } from '../../shared/plans';
import { readReminderSettings } from '../../shared/reminders';
import { shanghaiDayKey } from '../../shared/timetable';
import PlanColorControl from './PlanColorControl.vue';
import { normalizeHex } from '../../shared/appearance';
import Modal from './Modal.vue';
import { useLibrary } from '../stores/library';
import { useUnsavedCloseGuard } from '../composables/useUnsavedCloseGuard';
const api = window.teachshelf;
const props = defineProps<{
    task?: StudyTask;
    occurrence?: PlanOccurrence;
    initialDate?: string;
    initialCourseID?: string;
    initialMaterialIDs?: string[];
    creatingAssignment?: boolean;
    initialPreset?: 'timed' | 'unscheduled' | 'linked' | 'empty' | 'allDay';
    initialStart?: string;
    initialEnd?: string;
  }>(),
  emit = defineEmits<{ close: [] }>(),
  store = useLibrary();
const scope = ref<PlanEditScope>(
  props.occurrence && props.task?.repeatRule ? 'thisOccurrence' : 'all',
);
const currentParent = computed(
  () => store.state.tasks.find((t) => t.id === props.task?.id) ?? props.task,
);
function local(value?: SwiftDate) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(new Date(value === undefined ? Date.now() : dateMs(value)))
    .replace(' ', 'T');
}
function makeForm(task?: StudyTask) {
  const source = task ? readPlan(toRaw(task)) : undefined,
    rule = source?.repeatRule,
    reminder = source?.deadlineReminder;
  return {
    title: source?.title ?? (props.initialPreset === 'empty' ? '空' : ''),
    content: source?.content ?? '',
    kind:
      source?.kind ??
      (props.initialPreset === 'empty' ? '空' : props.initialPreset === 'linked' ? '作业' : '任务'),
    courseID: source?.courseID ?? props.initialCourseID ?? store.courseID ?? '',
    materialIDs: [...(source?.materialIDs ?? props.initialMaterialIDs ?? [])],
    startsAt: local(
      source?.startsAt ??
        props.initialStart ??
        (props.initialDate
          ? props.initialDate +
            (props.initialPreset === 'allDay' || props.initialPreset === 'timed'
              ? 'T00:00:00+08:00'
              : props.initialPreset === 'empty'
                ? 'T12:00:00+08:00'
                : 'T09:00:00+08:00')
          : undefined),
    ),
    endsAt: local(
      source?.endsAt ??
        props.initialEnd ??
        (source
          ? (dateMs(source.startsAt) - SWIFT_EPOCH_MS) / 1000 + 3600
          : props.initialDate
            ? props.initialPreset === 'allDay'
              ? addPlanDays(props.initialDate + 'T00:00:00+08:00', 1)
              : props.initialDate +
                (props.initialPreset === 'empty'
                  ? 'T13:00:00+08:00'
                  : props.initialPreset === 'timed'
                    ? 'T01:00:00+08:00'
                    : 'T10:00:00+08:00')
            : swiftNow() + 3600),
    ),
    hasEnd: source
      ? source.endsAt != null
      : !['unscheduled', 'linked'].includes(props.initialPreset ?? ''),
    hasExecutionTime:
      source?.hasExecutionTime ?? !['unscheduled', 'linked'].includes(props.initialPreset ?? ''),
    hasDeadline: source?.deadline != null,
    deadline: local(source?.deadline),
    deadlineMode:
      reminder == null ? 'inherit' : reminder === 'off' ? 'off' : reminder === 0 ? 'at' : 'before',
    deadlineMinutes: typeof reminder === 'number' && reminder > 0 ? reminder : 60,
    isAllDay: source?.isAllDay ?? props.initialPreset === 'allDay',
    deadlineIsAllDay: source?.deadlineIsAllDay ?? false,
    showOnCalendar: source?.showOnCalendar ?? true,
    showInMonth: source?.showInMonth ?? true,
    origin: source?.origin ?? 'activity',
    location: source?.location ?? '',
    colorHex: source?.colorHex as string | undefined,
    completionRequired:
      source?.completionRequired ?? (!props.initialPreset || props.initialPreset === 'linked'),
    repeats: !!rule,
    frequency: rule?.frequency ?? 'weekly',
    interval: rule?.interval ?? 1,
    repeatHasEnd: rule?.until != null,
    repeatEnd: shanghaiDayKey(rule?.until ?? addPlanDays(source?.startsAt ?? swiftNow(), 90)),
  };
}
function effective() {
  const task = currentParent.value;
  if (!task) return undefined;
  return scope.value === 'all' || !props.occurrence
    ? task
    : planSnapshot(toRaw(task), props.occurrence.originalDate);
}
const form = reactive(makeForm(effective()));
let lastValidStart = form.startsAt;
function changeStart(event: Event) {
  const next = (event.target as HTMLInputElement).value;
  form.startsAt = next;
  try {
    const offset = seconds(next) - seconds(lastValidStart);
    const end = seconds(form.endsAt);
    form.endsAt = local(end + offset);
    lastValidStart = next;
  } catch {
    // A partially entered date is still editable; don't shift from an invalid value.
  }
}
const inheritedColor = computed(
  () =>
    store.state.courses.find((c) => c.id === form.courseID)?.colorHex ?? store.state.accentColor,
);
function seconds(value: string) {
  const ms = Date.parse(value.length === 10 ? value + 'T00:00:00+08:00' : value + ':00+08:00');
  if (!Number.isFinite(ms)) throw new Error('请输入有效的北京时间');
  return (ms - SWIFT_EPOCH_MS) / 1000;
}
const reminderSettings = computed(() => readReminderSettings(store.state.reminders));
const reminderHint = computed(() => {
  if (form.deadlineMode === 'off') return '只关闭截止提醒，开始提醒不受影响。';
  if (!reminderSettings.value.enabled) return '提醒已暂停。请在“提醒”页打开总开关。';
  if (form.deadlineMode !== 'inherit') return '仅按此设置发送一次截止提醒，开始提醒不受影响。';
  const rules = reminderSettings.value.rules.filter(
    (rule) =>
      rule.enabled &&
      rule.kind === 'planDeadline' &&
      (!rule.planID || rule.planID === props.task?.id) &&
      (!rule.courseID || rule.courseID === form.courseID),
  );
  if (!rules.length) return '没有匹配的全局截止规则，可在此单独设置提醒。';
  if (rules.length > 1) return `当前有 ${rules.length} 条匹配的截止规则，可在“提醒”页查看。`;
  const minutes = rules[0].minutesBefore;
  return minutes === 0
    ? '按全局规则在截止时提醒。'
    : `按全局规则在截止${minutes > 0 ? '前' : '后'} ${Math.abs(minutes)} 分钟提醒。`;
});
function values() {
  return {
    title: form.title,
    content: form.content,
    kind: form.kind.trim(),
    courseID: form.courseID || null,
    materialIDs: [...form.materialIDs],
    startsAt: seconds(form.hasExecutionTime ? form.startsAt : lastValidStart),
    endsAt: form.hasEnd && (form.hasExecutionTime || form.endsAt) ? seconds(form.endsAt) : null,
    hasExecutionTime: form.hasExecutionTime,
    deadline: form.hasDeadline ? seconds(form.deadline) : null,
    deadlineReminder:
      !form.hasDeadline || form.deadlineMode === 'inherit'
        ? null
        : form.deadlineMode === 'off'
          ? 'off'
          : form.deadlineMode === 'at'
            ? 0
            : form.deadlineMinutes,
    isAllDay: form.isAllDay,
    deadlineIsAllDay: form.deadlineIsAllDay,
    showOnCalendar: form.showOnCalendar,
    location: form.location,
    colorHex: normalizeHex(form.colorHex ?? inheritedColor.value),
    completionRequired: form.completionRequired,
    origin: form.origin,
    showInMonth: form.showInMonth,
    repeatRule: form.repeats
      ? {
          frequency: form.frequency,
          interval: Number(form.interval),
          ...(form.repeatHasEnd ? { until: seconds(form.repeatEnd) } : {}),
        }
      : null,
  };
}
const initial = ref(values());
// Compare raw input, including partially entered dates that cannot be serialized for save.
const initialDraft = ref(JSON.stringify(form));
const dirty = computed(() => JSON.stringify(form) !== initialDraft.value);
const saving = ref(false);
useUnsavedCloseGuard(() => dirty.value || saving.value);
const expectedRevision = ref(store.snapshot?.revision);
async function mayDiscard(changingScope = false) {
  if (saving.value || store.confirmRequest) return false;
  return (
    !dirty.value ||
    (await store.confirm(
      '丢弃未保存的计划修改？',
      changingScope
        ? '切换修改范围会重新载入计划。选择取消可继续编辑当前内容。'
        : '选择取消可继续编辑。',
      '丢弃修改',
    ))
  );
}
async function close() {
  if (await mayDiscard()) emit('close');
}
async function changeScope(event: Event) {
  const control = event.currentTarget as HTMLSelectElement;
  const next = control.value as PlanEditScope;
  // Keep the old scope and draft in place until the user explicitly discards them.
  control.value = scope.value;
  if (next === scope.value || !(await mayDiscard(true)) || !control.isConnected) return;
  scope.value = next;
  Object.assign(form, makeForm(effective()));
  lastValidStart = form.startsAt;
  initial.value = values();
  initialDraft.value = JSON.stringify(form);
  expectedRevision.value = store.snapshot?.revision;
}
const single = computed(
  () => !!props.occurrence && !!props.task?.repeatRule && scope.value === 'thisOccurrence',
);
const materials = computed(() =>
  store.state.materials.filter(
    (m) => !form.courseID || m.courseID === form.courseID || form.materialIDs.includes(m.id),
  ),
);
const scopeHint = computed(
  () =>
    ({
      all: '修改整组计划；已设置的单次例外会按实际覆盖字段保留。',
      thisOccurrence: '只调整原始发生日对应的本次安排，不改变其他发生项。',
      thisAndFuture: '从本次开始拆分为新计划；此前发生项保留。',
    })[scope.value],
);
const validation = computed(() => {
  try {
    if (!normalizeHex(form.colorHex ?? inheritedColor.value)) return '计划颜色须为六位 HEX 颜色。';
    if (currentParent.value?.archivedAt != null) return '归档计划为只读，请先恢复归档。';
    const next = values();
    if (form.hasExecutionTime && next.endsAt != null && next.endsAt < next.startsAt)
      return '结束时间不能早于开始时间。';
    if (
      form.hasDeadline &&
      form.deadlineMode === 'before' &&
      (!Number.isInteger(form.deadlineMinutes) ||
        form.deadlineMinutes < 1 ||
        form.deadlineMinutes > MAX_DEADLINE_REMINDER_MINUTES)
    )
      return '请填写提前分钟数，范围为 1–10080 的整数。';
    if (form.repeats && !form.hasExecutionTime && !form.hasDeadline)
      return '重复计划需要执行时间或截止时间。';
    if (
      form.repeats &&
      !single.value &&
      form.repeatHasEnd &&
      form.repeatEnd < (form.hasExecutionTime ? form.startsAt : form.deadline).slice(0, 10)
    )
      return '重复结束日期不能早于首次发生日。';
    if (
      form.repeats &&
      (!Number.isInteger(Number(form.interval)) ||
        Number(form.interval) < 1 ||
        Number(form.interval) > 366)
    )
      return '重复间隔应为 1–366。';
    return '';
  } catch {
    return '请输入完整的日期和时间。';
  }
});
async function save() {
  if (saving.value || store.confirmRequest) return;
  if (validation.value) {
    store.error = validation.value;
    return;
  }
  const next = values();
  const payload: Record<string, unknown> = {
    ...(props.task ? { id: props.task.id } : {}),
    title: next.title,
  };
  for (const [key, value] of Object.entries(next)) {
    if (single.value && ['repeatRule', 'origin', 'showOnCalendar'].includes(key)) continue;
    if (
      (key === 'colorHex' && !effective()?.colorHex) ||
      !props.task ||
      JSON.stringify(value) !== JSON.stringify(initial.value[key as keyof typeof next])
    )
      payload[key] = value;
  }
  saving.value = true;
  try {
    const result = await store.change(
      () =>
        api.savePlan(
          payload as Parameters<typeof api.savePlan>[0],
          scope.value,
          props.occurrence?.originalDate,
          props.task ? expectedRevision.value : undefined,
        ),
      '计划已保存',
    );
    if (result) emit('close');
  } finally {
    saving.value = false;
  }
}
</script>
<template>
  <Modal
    :width="650"
    :title="task ? '编辑计划' : creatingAssignment ? '新建作业' : '新建计划'"
    @close="close"
    ><form class="form-stack" :inert="saving" @submit.prevent="save">
      <div v-if="occurrence && task?.repeatRule" class="scope-editor">
        <label
          >修改范围<select v-choice :value="scope" @change="changeScope" aria-label="修改范围">
            <option value="thisOccurrence">仅本次</option>
            <option value="thisAndFuture">本次及以后</option>
            <option value="all">整组计划</option>
          </select></label
        >
        <p class="field-note">{{ scopeHint }}</p>
        <p class="field-note">
          原始发生日：{{ local(occurrence.originalDate).replace('T', ' ') }}（北京时间）
        </p>
      </div>
      <label>计划名称<input v-model="form.title" required maxlength="500" /></label
      ><label>内容<textarea v-model="form.content" rows="3" /></label>
      <div class="form-row">
        <label
          >类型<input v-model="form.kind" list="plan-kinds" required /><datalist id="plan-kinds">
            <option>任务</option>
            <option>作业</option>
            <option>考试</option>
            <option>活动</option>
            <option>复习</option>
          </datalist></label
        ><label
          >课程<select v-choice aria-label="课程" v-model="form.courseID">
            <option value="">不关联课程</option>
            <option v-for="c in store.state.courses" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select></label
        >
      </div>
      <p v-if="form.kind.trim() === '作业'" class="field-note">
        可在作业中心记录进度。「已完成待提交」仍会提醒，确认提交后停止提醒。
      </p>
      <label
        >计划类型<select v-choice v-model="form.origin" aria-label="计划类型" :disabled="single">
          <option value="activity">活动计划</option>
          <option value="fixed">固定计划</option>
        </select></label
      >
      <div class="form-row">
        <label class="check-label"
          ><input type="checkbox" v-model="form.hasExecutionTime" />安排执行时间</label
        ><label class="check-label"><input type="checkbox" v-model="form.isAllDay" />全天</label>
      </div>
      <label v-if="form.hasExecutionTime"
        >开始时间<input
          type="datetime-local"
          :value="form.startsAt"
          @input="changeStart"
          required
        /><small class="field-note">所有计划时间按北京时间保存和展示。</small></label
      ><label v-if="form.hasExecutionTime" class="check-label"
        ><input type="checkbox" v-model="form.hasEnd" />设置结束时间</label
      ><label v-if="form.hasExecutionTime && form.hasEnd"
        >结束时间<input type="datetime-local" v-model="form.endsAt" required /></label
      ><label class="check-label"
        ><input type="checkbox" v-model="form.hasDeadline" />设置截止时间</label
      >
      <div v-if="form.hasDeadline" class="form-row">
        <label>截止时间<input type="datetime-local" v-model="form.deadline" required /></label
        ><label class="check-label"
          ><input type="checkbox" v-model="form.deadlineIsAllDay" />截止日全天</label
        >
      </div>
      <template v-if="form.hasDeadline">
        <div class="form-row">
          <label
            >截止提醒
            <select v-choice v-model="form.deadlineMode" aria-label="截止提醒">
              <option value="inherit">沿用全局规则</option>
              <option value="at">截止时提醒</option>
              <option value="before">提前提醒</option>
              <option value="off">关闭截止提醒</option>
            </select>
          </label>
          <label v-if="form.deadlineMode === 'before'"
            >提前分钟数
            <input
              type="number"
              min="1"
              :max="MAX_DEADLINE_REMINDER_MINUTES"
              step="1"
              v-model.number="form.deadlineMinutes"
              required
            />
          </label>
        </div>
        <small class="field-note" role="status">
          {{ reminderHint
          }}<template v-if="form.deadlineIsAllDay && form.deadlineMode !== 'off'"
            >全天截止按北京时间 23:59 计算。</template
          >
        </small>
      </template>
      <label>地点<input v-model="form.location" /></label>
      <PlanColorControl v-model="form.colorHex" :inherited-hex="inheritedColor" />
      <div class="repeat-editor">
        <label class="check-label"
          ><input type="checkbox" v-model="form.repeats" :disabled="single" />重复安排</label
        ><template v-if="form.repeats"
          ><div class="form-row">
            <label
              >重复频率<select
                v-choice
                v-model="form.frequency"
                aria-label="重复频率"
                :disabled="single"
              >
                <option value="daily">每天</option>
                <option value="weekly">每周</option>
                <option value="monthly">每月</option>
              </select></label
            ><label
              >重复间隔<input
                type="number"
                min="1"
                max="366"
                step="1"
                v-model.number="form.interval"
                :disabled="single"
                required
            /></label>
          </div>
          <label class="check-label"
            ><input
              type="checkbox"
              v-model="form.repeatHasEnd"
              :disabled="single"
            />设置重复结束日期</label
          ><label v-if="form.repeatHasEnd"
            >重复至（含当天）<input
              type="date"
              v-model="form.repeatEnd"
              :disabled="single"
              required
          /></label>
          <p v-if="single" class="field-note">
            修改重复规则需选择“本次及以后”或“整组计划”。
          </p></template
        >
      </div>
      <div class="form-row">
        <label class="check-label"
          ><input type="checkbox" v-model="form.completionRequired" />需要标记完成</label
        ><label class="check-label"
          ><input
            type="checkbox"
            v-model="form.showOnCalendar"
            :disabled="single"
          />显示在日历</label
        >
      </div>
      <label class="check-label"
        ><input type="checkbox" v-model="form.showInMonth" />执行安排显示在月历</label
      ><label v-if="materials.length"
        >关联资料<select
          v-model="form.materialIDs"
          multiple
          class="material-select"
          aria-label="关联资料"
        >
          <option v-for="m in materials" :key="m.id" :value="m.id">{{ m.title }}</option></select
        ><small class="field-note">按住 Command / Ctrl 可选择多份资料。</small></label
      >
      <p v-if="validation" class="warning-banner">{{ validation }}</p>
      <div class="dialog-actions">
        <span class="spacer" /><button type="button" @click="close">取消</button
        ><button class="primary" :disabled="!form.title.trim() || !!store.busy || !!validation">
          保存
        </button>
      </div>
    </form></Modal
  >
</template>

<style scoped>
.material-select {
  min-height: 90px;
}
.scope-editor,
.repeat-editor {
  display: flex;
  flex-direction: column;
  gap: 13px;
  padding: 14px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
}
.scope-editor .field-note {
  font-size: 10px;
}
</style>
