<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, toRaw, watch } from 'vue';
import Modal from './Modal.vue';
import { useLibrary } from '../stores/library';
import { useUnsavedCloseGuard } from '../composables/useUnsavedCloseGuard';
import { dateMs, SWIFT_EPOCH_MS } from '../../shared/model';
import { readReminderSettings, validateReminderRule } from '../../shared/reminders';
import type { ReminderRule } from '../../shared/reminders';

const props = defineProps<{ rule: ReminderRule; creating?: boolean }>(),
  emit = defineEmits<{ close: []; saved: [] }>(),
  store = useLibrary(),
  api = window.teachshelf;
const workspace = store.workspaceID,
  guard = { root: store.snapshot!.root, revision: store.snapshot!.revision },
  settings = JSON.parse(JSON.stringify(readReminderSettings(store.state.reminders))) as ReturnType<
    typeof readReminderSettings
  >,
  form = reactive(JSON.parse(JSON.stringify(props.rule)) as ReminderRule),
  error = ref(''),
  testing = ref(false),
  saving = ref(false),
  testResult = ref('');
let active = true;
function localDate(value: number | string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(new Date(dateMs(value)))
    .replace(' ', 'T');
}
const fireAt = ref(localDate(form.fireAt ?? new Date(Date.now() + 3600000).toISOString()));
const initial = JSON.stringify({ form, fireAt: fireAt.value });
const dirty = computed(() => JSON.stringify({ form, fireAt: fireAt.value }) !== initial);
const busy = computed(() => testing.value || saving.value);
useUnsavedCloseGuard(() => dirty.value || busy.value);
const examplePython = `import json
import sys
from datetime import datetime

context = json.load(sys.stdin)
now = datetime.fromisoformat(context["now"].replace("Z", "+00:00"))
result = {"trigger": False}
# 示例：有计划将在 10 分钟内开始时提醒。
for plan in context["occurrences"]:
    seconds = (datetime.fromisoformat(plan["starts_at"].replace("Z", "+00:00")) - now).total_seconds()
    if 0 < seconds <= 600:
        result = {"trigger": True, "key": plan["id"],
                  "title": plan["title"], "body": "计划将在 10 分钟内开始"}
        break
print(json.dumps(result, ensure_ascii=False))`;
watch(
  () => form.kind,
  (kind) => {
    error.value = '';
    testResult.value = '';
    if (kind === 'python' && !form.pythonSource.trim()) form.pythonSource = examplePython;
  },
);
function values() {
  const value = { ...toRaw(form) };
  if (value.kind === 'date') {
    const ms = Date.parse(fireAt.value + ':00+08:00');
    if (!Number.isFinite(ms)) throw new Error('请输入完整的首次提醒日期和时间。');
    value.fireAt = (ms - SWIFT_EPOCH_MS) / 1000;
  }
  return validateReminderRule(value);
}
const validation = computed(() => {
  try {
    values();
    return '';
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
});
async function mayClose() {
  if (busy.value) return false;
  return (
    !dirty.value ||
    (await store.confirm('丢弃未保存的提醒规则？', '选择取消可继续编辑。', '丢弃修改'))
  );
}
async function close() {
  if (await mayClose()) emit('close');
}
const releaseLeaveGuard = store.registerLeaveGuard(mayClose);
onUnmounted(() => {
  active = false;
  releaseLeaveGuard();
});
watch(
  () => store.workspaceID,
  (value) => {
    if (value !== workspace) emit('close');
  },
);
async function save() {
  if (busy.value) return;
  error.value = '';
  try {
    const rule = values();
    saving.value = true;
    const index = settings.rules.findIndex((r) => r.id === rule.id);
    const rules = [...settings.rules];
    if (index < 0) rules.push(rule);
    else rules[index] = rule;
    const result = await api.saveReminders({ ...settings, rules }, guard);
    if (!active || store.workspaceID !== workspace) return;
    store.accept(result);
    store.status = '提醒规则已保存';
    emit('saved');
    emit('close');
  } catch (e) {
    if (active) error.value = e instanceof Error ? e.message : String(e);
  } finally {
    saving.value = false;
  }
}
async function testPython() {
  if (busy.value) return;
  error.value = '';
  testResult.value = '';
  try {
    const rule = values();
    testing.value = true;
    const result = await api.testReminderPython(rule, guard);
    if (!active || store.workspaceID !== workspace) return;
    testResult.value = result.trigger
      ? [
          '条件满足',
          result.title || rule.title || rule.name,
          result.body || rule.body,
          result.key ? '事件标识：' + result.key : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : '运行成功 · 条件未满足';
  } catch (e) {
    if (active) error.value = e instanceof Error ? e.message : String(e);
  } finally {
    testing.value = false;
  }
}
</script>

<template>
  <Modal :title="creating ? '新建提醒规则' : '编辑提醒规则'" :width="720" @close="close">
    <form class="form-stack reminder-editor" @submit.prevent="save">
      <fieldset :disabled="busy">
        <div class="reminder-editor-toggle">
          <span>启用此规则</span
          ><label class="switch"
            ><input v-model="form.enabled" type="checkbox" aria-label="启用此规则" /><span
          /></label>
        </div>
        <label
          >规则名称<input v-model="form.name" aria-label="规则名称" maxlength="200" required
        /></label>
        <label
          >触发条件<select v-choice v-model="form.kind" aria-label="触发条件">
            <option value="planStart">计划开始</option>
            <option value="planDeadline">计划截止</option>
            <option value="date">指定时间</option>
            <option value="python">Python 条件</option>
          </select></label
        >
        <template v-if="form.kind === 'planStart' || form.kind === 'planDeadline'">
          <label
            >{{
              form.kind === 'planDeadline'
                ? '提前分钟（0 为截止时，负数为截止后）'
                : '提前分钟（0 为开始时，负数为开始后）'
            }}<input
              v-model.number="form.minutesBefore"
              type="number"
              aria-label="提前分钟"
              min="-10080"
              max="10080"
              step="1"
              required
          /></label>
          <div class="form-row">
            <label
              >课程范围<select v-choice v-model="form.courseID" aria-label="课程范围">
                <option :value="undefined">所有课程</option>
                <option v-for="course in store.state.courses" :key="course.id" :value="course.id">
                  {{ course.name }}
                </option>
                <option
                  v-if="form.courseID && !store.state.courses.some((c) => c.id === form.courseID)"
                  :value="form.courseID"
                >
                  已移除的课程
                </option>
              </select></label
            >
            <label
              >计划范围<select v-choice v-model="form.planID" aria-label="计划范围">
                <option :value="undefined">
                  {{ form.kind === 'planDeadline' ? '所有计划' : '所有计划与课表' }}
                </option>
                <option v-for="plan in store.state.tasks" :key="plan.id" :value="plan.id">
                  {{ plan.title }}
                </option>
                <option
                  v-if="form.planID && !store.state.tasks.some((p) => p.id === form.planID)"
                  :value="form.planID"
                >
                  已移除的计划
                </option>
              </select></label
            >
          </div>
          <p class="field-note" v-if="form.kind === 'planDeadline'">
            按每次计划的截止时间提醒，无需设置执行时间。全天截止按北京时间当天 23:59
            计算，可提前或延后最多 7 天。
          </p>
          <p class="field-note" v-else>可提前或延后最多 7 天。全天计划以当天 00:00 为开始时间。</p>
        </template>
        <template v-else-if="form.kind === 'date'">
          <label
            >首次提醒（北京时间）<input
              v-model="fireAt"
              type="datetime-local"
              aria-label="首次提醒"
              required
          /></label>
          <label
            >重复间隔（分钟，0 为仅一次）<input
              v-model.number="form.repeatMinutes"
              type="number"
              aria-label="重复间隔"
              min="0"
              max="525600"
              step="1"
              required
          /></label>
          <p class="field-note">
            每天填写 1440，每周填写 10080。按首次提醒时间循环，不补发已过去的提醒。
          </p>
        </template>
        <template v-else>
          <label
            >Python 3 解释器<input
              v-model="form.pythonExecutable"
              aria-label="Python 3 解释器"
              placeholder="Python 3 可执行文件的绝对路径"
              maxlength="4096"
              required
          /></label>
          <div class="form-row">
            <label
              >检查间隔（秒）<input
                v-model.number="form.checkIntervalSeconds"
                type="number"
                aria-label="检查间隔"
                min="30"
                max="86400"
                step="1"
                required
            /></label>
            <label
              >冷却时间（秒）<input
                v-model.number="form.cooldownSeconds"
                type="number"
                aria-label="冷却时间"
                min="0"
                max="31536000"
                step="1"
                required
            /></label>
          </div>
          <div class="python-editor-heading">
            <label for="reminder-python-source">条件脚本</label
            ><button type="button" :disabled="!!validation" @click="testPython">试运行</button>
          </div>
          <textarea
            id="reminder-python-source"
            v-model="form.pythonSource"
            class="python-source"
            aria-label="Python 条件源码"
            spellcheck="false"
            autocapitalize="off"
            rows="10"
            required
          />
          <p v-if="testResult" class="python-result" role="status">{{ testResult }}</p>
          <p class="field-note">
            stdin 是计划上下文 JSON；stdout 输出 {"trigger": true, "key": "本次事件标识", "title":
            "标题", "body": "内容"}。相同 key 去重；省略 key 时仅在 false → true 时发送。
          </p>
          <p class="field-note">
            代码以当前用户权限运行，可访问文件与网络。每次最多 10
            秒；试运行会执行代码，但不发送通知。保存或试运行时将请求系统确认执行权限。
          </p>
        </template>
        <h3>通知内容</h3>
        <label
          >标题（留空自动生成）<input v-model="form.title" aria-label="通知标题" maxlength="500"
        /></label>
        <label
          >正文（留空自动生成）<textarea
            v-model="form.body"
            aria-label="通知正文"
            rows="2"
            maxlength="4000"
          />
        </label>
        <label class="check-label"><input v-model="form.sound" type="checkbox" />播放提示音</label>
      </fieldset>
      <p v-if="error || validation" class="reminder-error" role="alert">
        {{ error || validation }}
      </p>
      <div class="dialog-actions">
        <span v-if="busy" class="field-note" role="status">{{
          testing ? '正在检查…' : '正在保存…'
        }}</span
        ><span class="spacer" /><button type="button" :disabled="busy" @click="close">取消</button
        ><button class="primary" type="submit" :disabled="busy || !!validation">保存</button>
      </div>
    </form>
  </Modal>
</template>

<style scoped>
.reminder-editor fieldset {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.reminder-editor-toggle,
.python-editor-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.reminder-editor h3 {
  border-top: 1px solid var(--border);
  padding-top: 18px;
  margin: 5px 0 0;
  font-size: 13px;
}
.reminder-editor .field-note {
  margin: -4px 0 0;
  line-height: 1.7;
  white-space: normal;
}
.python-source {
  font:
    12px/1.65 ui-monospace,
    SFMono-Regular,
    Menlo,
    monospace;
  min-height: 190px;
  resize: vertical;
  tab-size: 4;
}
.python-result {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
  overflow-wrap: anywhere;
  user-select: text;
}
.reminder-error {
  color: var(--danger);
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  user-select: text;
}
.reminder-editor .switch {
  gap: 0;
}
</style>
