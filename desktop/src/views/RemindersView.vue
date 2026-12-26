<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { Bell, BellOff, CalendarClock, Clock, Plus, Terminal, Trash2 } from 'lucide-vue-next';
import ReminderEditor from '../components/ReminderEditor.vue';
import { useLibrary } from '../stores/library';
import { useLibraryCatalog } from '../stores/library-catalog';
import { dateMs } from '../../shared/model';
import {
  CUSTOM_DEADLINE_SOURCE,
  defaultReminderRule,
  readReminderSettings,
  reminderSummary,
} from '../../shared/reminders';
import type { ReminderDispatch, ReminderRule, ReminderStatus } from '../../shared/reminders';

const store = useLibrary(),
  catalog = useLibraryCatalog(),
  api = window.teachshelf;
const dispatchLabels: Record<ReminderDispatch['state'], string> = {
  requested: '已请求，未确认',
  accepted: '系统已受理',
  clicked: '已点击',
  failed: '发送失败',
  suppressed: '测试环境未发送',
};
const primary = computed(() => catalog.items.find((entry) => entry.currentSemester));
const settings = computed(() => readReminderSettings(store.state.reminders));
const status = ref<ReminderStatus>(),
  statusError = ref(''),
  refreshing = ref(false),
  editing = ref<ReminderRule>(),
  creating = ref(false),
  acting = ref(false),
  pendingEnabled = ref<boolean>(),
  pendingRule = ref<{ id: string; enabled: boolean }>();
const disabled = computed(() => acting.value || !!store.busy || !store.snapshot);
let active = true,
  request = 0,
  timer: ReturnType<typeof setTimeout> | undefined;
function date(value: number | string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(dateMs(value)));
}
async function refresh() {
  const id = ++request,
    workspace = store.workspaceID;
  refreshing.value = true;
  try {
    const value = await api.reminderStatus();
    if (!active || id !== request || workspace !== store.workspaceID) return;
    status.value = value;
    statusError.value = '';
  } catch (e) {
    if (active && id === request) statusError.value = e instanceof Error ? e.message : String(e);
  } finally {
    if (active && id === request) refreshing.value = false;
  }
}
function scheduleRefresh() {
  async function tick() {
    if (!document.hidden) await refresh();
    if (active) scheduleRefresh();
  }
  timer = setTimeout(() => void tick(), 15000);
}
function visibility() {
  if (!document.hidden) void refresh();
}
onMounted(() => {
  scheduleRefresh();
  document.addEventListener('visibilitychange', visibility);
});
onUnmounted(() => {
  active = false;
  request++;
  clearTimeout(timer);
  document.removeEventListener('visibilitychange', visibility);
});
watch(
  () => [store.workspaceID, store.snapshot?.revision, catalog.current?.archived, primary.value?.id],
  () => {
    void refresh();
  },
  { immediate: true },
);
watch(
  () => store.workspaceID,
  () => {
    editing.value = undefined;
    status.value = undefined;
  },
);
async function save(next: typeof settings.value) {
  const snapshot = store.snapshot;
  if (!snapshot || disabled.value) return;
  acting.value = true;
  try {
    await store.change(
      () => api.saveReminders(next, { root: snapshot.root, revision: snapshot.revision }),
      '提醒设置已保存',
    );
    await refresh();
  } finally {
    acting.value = false;
  }
}
async function toggleEnabled(event: Event) {
  const enabled = (event.target as HTMLInputElement).checked;
  pendingEnabled.value = enabled;
  try {
    await save({ ...settings.value, enabled });
  } finally {
    pendingEnabled.value = undefined;
  }
}
async function toggleRule(rule: ReminderRule, event: Event) {
  const enabled = (event.target as HTMLInputElement).checked;
  pendingRule.value = { id: rule.id, enabled };
  try {
    await save({
      ...settings.value,
      rules: settings.value.rules.map((r) => (r.id === rule.id ? { ...r, enabled } : r)),
    });
  } finally {
    pendingRule.value = undefined;
  }
}
function edit(rule?: ReminderRule) {
  if (disabled.value) return;
  creating.value = !rule;
  editing.value = rule ?? defaultReminderRule(crypto.randomUUID().toUpperCase());
}
async function remove(rule: ReminderRule) {
  if (disabled.value) return;
  const workspace = store.workspaceID;
  if (
    !(await store.confirm('删除提醒规则？', `“${rule.name}”尚未发送的对应提醒会一并撤销。`, '删除'))
  )
    return;
  if (!active || store.workspaceID !== workspace) return;
  await save({ ...settings.value, rules: settings.value.rules.filter((r) => r.id !== rule.id) });
}
async function testNotification() {
  if (disabled.value) return;
  acting.value = true;
  try {
    await store.run(() => api.testReminder(), '已请求发送测试通知');
    await refresh();
  } finally {
    acting.value = false;
  }
}
</script>

<template>
  <div class="reminder-workspace">
    <div class="reminder-content">
      <header class="reminder-heading">
        <div>
          <h1>提醒</h1>
          <p v-if="catalog.current?.archived">学期已归档，恢复学期后提醒规则才会生效。</p>
          <p v-else-if="catalog.current?.currentSemester">
            当前学期 · 切换资料库后仍按规则检查截止提醒。
          </p>
          <p v-else-if="primary">
            这里的设置仅影响本库。「{{ primary.name }}」的截止提醒按该库规则运行。
          </p>
          <p v-else>指定当前学期后，切换资料库也能收到该学期的截止提醒。</p>
        </div>
        <div class="reminder-master">
          <span>启用提醒</span
          ><label class="switch"
            ><input
              type="checkbox"
              aria-label="启用提醒"
              :checked="pendingEnabled ?? settings.enabled"
              :disabled="disabled"
              @change="toggleEnabled" /><span
          /></label>
        </div>
      </header>
      <section class="notification-status" aria-label="系统通知状态">
        <component :is="status?.supported ? Bell : BellOff" :size="25" />
        <div class="notification-status-copy">
          <strong>{{
            status
              ? status.supported
                ? '系统支持通知'
                : '当前系统不支持通知'
              : '正在检查通知状态…'
          }}</strong>
          <p role="status">
            {{ statusError || status?.status || '正在读取系统通知与提醒运行状态' }}
          </p>
          <p v-if="status?.supported">若收不到测试通知，请在系统设置中允许 Teachshell 发送通知。</p>
        </div>
        <div class="notification-actions">
          <button
            :disabled="disabled"
            @click="store.run(() => api.openNotificationSettings(), '已打开系统通知设置')"
          >
            系统设置</button
          ><button :disabled="disabled || !status?.supported" @click="testNotification">
            测试通知
          </button>
        </div>
      </section>
      <section class="reminder-rules" aria-labelledby="reminder-rules-title">
        <header class="reminder-section-heading">
          <h2 id="reminder-rules-title">
            提醒规则 <span>{{ settings.rules.length }}</span>
          </h2>
          <button :disabled="disabled || settings.rules.length >= 100" @click="edit()">
            <Plus :size="15" />新建规则
          </button>
        </header>
        <p class="reminder-footnote">
          编辑计划时可单独设置或关闭截止提醒。单独设置会替代匹配的截止规则，仍受“启用提醒”总开关控制。
        </p>
        <article
          v-for="rule in settings.rules"
          :key="rule.id"
          class="reminder-rule"
          :data-rule-id="rule.id"
        >
          <component
            :is="rule.kind === 'python' ? Terminal : rule.kind === 'date' ? Clock : CalendarClock"
            :size="23"
            class="rule-symbol"
          />
          <div class="reminder-rule-copy">
            <h3>{{ rule.name }}</h3>
            <p>{{ reminderSummary(rule) }}</p>
            <p
              v-if="rule.kind === 'python' && status?.ruleStatus[rule.id]"
              class="rule-runtime-status"
            >
              {{ status.ruleStatus[rule.id] }}
            </p>
          </div>
          <div class="reminder-rule-actions">
            <label class="switch"
              ><input
                type="checkbox"
                :aria-label="'启用' + rule.name"
                :checked="pendingRule?.id === rule.id ? pendingRule.enabled : rule.enabled"
                :disabled="disabled"
                @change="toggleRule(rule, $event)" /><span /></label
            ><button :disabled="disabled" :aria-label="'编辑' + rule.name" @click="edit(rule)">
              编辑</button
            ><button
              class="icon-button"
              :disabled="disabled"
              :aria-label="'删除' + rule.name"
              title="删除规则"
              @click="remove(rule)"
            >
              <Trash2 :size="16" />
            </button>
          </div>
        </article>
        <p v-if="!settings.rules.length" class="reminder-empty">
          还没有规则。新建一条时间或 Python 条件提醒。
        </p>
      </section>
      <section class="reminder-upcoming" aria-labelledby="reminder-upcoming-title">
        <header class="reminder-section-heading">
          <h2 id="reminder-upcoming-title">即将提醒</h2>
          <button class="text-button" :disabled="refreshing" @click="refresh">
            {{ refreshing ? '正在刷新…' : '刷新' }}
          </button>
        </header>
        <p v-if="statusError" class="reminder-load-error" role="alert">{{ statusError }}</p>
        <p v-else-if="!status?.upcoming.length" class="reminder-empty">
          {{
            !settings.enabled
              ? '提醒已暂停，启用后将继续检查规则。'
              : refreshing && !status
                ? '正在读取待发送提醒…'
                : '当前没有待发送的时间提醒'
          }}
        </p>
        <ol v-else>
          <li v-for="item in status.upcoming.slice(0, 8)" :key="item.id">
            <time :datetime="new Date(dateMs(item.fireAt)).toISOString()">{{
              date(item.fireAt)
            }}</time
            ><strong :title="item.title">{{ item.title }}</strong
            ><span :title="item.body"
              ><template v-if="item.ruleID === CUSTOM_DEADLINE_SOURCE">单独设置 · </template
              >{{ item.body }}</span
            >
          </li>
        </ol>
      </section>
      <details :key="store.workspaceID" class="reminder-history">
        <summary>
          发送记录
          <span v-if="status?.historyError" class="reminder-load-error">{{
            status.historyError
          }}</span>
          <span
            v-else-if="status?.history?.length"
            :class="{ failed: status.history[0].state === 'failed' }"
          >
            最近一次 · {{ dispatchLabels[status.history[0].state] }}
          </span>
          <span v-else>暂无记录</span>
        </summary>
        <p class="reminder-footnote">
          本机仅保留这个资料库最近 30 次请求。系统受理后，通知仍可能被专注模式或系统设置隐藏。
        </p>
        <ol v-if="status?.history?.length" aria-label="本库提醒发送记录">
          <li v-for="row in status.history" :key="row.id">
            <time :datetime="new Date(dateMs(row.attemptedAt)).toISOString()">{{
              date(row.attemptedAt)
            }}</time>
            <div>
              <strong :title="row.title">{{ row.title }}</strong>
              <p v-if="row.catchUp" class="muted">补提醒 · 原定 {{ date(row.scheduledAt) }}</p>
              <p v-if="row.reason" class="failed">{{ row.reason }}</p>
            </div>
            <span :class="{ failed: row.state === 'failed' }">{{ dispatchLabels[row.state] }}</span>
          </li>
        </ol>
      </details>
      <p class="reminder-footnote">
        “计划开始”适用于有开始时间的计划与课表。“计划截止”跟随截止时间，即使未安排执行时间也能提醒。已完成、已取消和已归档的安排会跳过。应用运行时持续检查未来
        30 天内的计划提醒与指定时间规则；退出 Teachshell 后不会发送提醒。Python
        条件仅在应用运行时检查，休眠期间不执行。
      </p>
    </div>
    <ReminderEditor
      v-if="editing"
      :key="editing.id"
      :rule="editing"
      :creating="creating"
      @close="editing = undefined"
      @saved="refresh"
    />
  </div>
</template>

<style scoped>
.reminder-workspace {
  height: 100%;
  overflow: auto;
}
.reminder-content {
  max-width: 1000px;
  padding: 28px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 22px;
}
.reminder-heading,
.reminder-section-heading,
.reminder-master,
.notification-status,
.notification-actions,
.reminder-rule,
.reminder-rule-actions {
  display: flex;
  align-items: center;
  gap: 14px;
}
.reminder-heading {
  align-items: flex-start;
  justify-content: space-between;
}
.reminder-heading h1 {
  font-size: 27px;
  font-weight: 600;
  margin: 0;
}
.reminder-heading p {
  color: var(--muted);
  margin: 7px 0 0;
  font-size: 13px;
  line-height: 1.6;
}
.reminder-master {
  flex-shrink: 0;
  gap: 8px;
  padding-top: 8px;
  font-size: 12px;
}
.notification-status {
  border: 1px solid var(--border);
  border-radius: 9px;
  padding: 16px;
}
.notification-status > svg,
.rule-symbol {
  color: var(--accent);
  flex-shrink: 0;
}
.notification-status-copy,
.reminder-rule-copy {
  flex: 1;
  min-width: 0;
}
.notification-status strong,
.reminder-rule h3 {
  font-size: 13px;
  font-weight: 500;
  margin: 0;
}
.notification-status p,
.reminder-rule p {
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted);
  margin: 4px 0 0;
  overflow-wrap: anywhere;
}
.notification-status p,
.rule-runtime-status {
  user-select: text;
}
.notification-actions {
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 7px;
}
.reminder-section-heading {
  justify-content: space-between;
  margin-bottom: 12px;
}
.reminder-section-heading h2 {
  font-size: 14px;
  font-weight: 600;
  margin: 0;
}
.reminder-section-heading h2 span {
  margin-left: 6px;
  font-weight: 400;
  color: var(--muted);
}
.reminder-rule {
  padding: 16px;
  margin-top: 10px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--accent) 3.5%, transparent);
}
.reminder-rule h3 {
  overflow-wrap: anywhere;
}
.reminder-rule-actions {
  gap: 10px;
  flex-shrink: 0;
}
.reminder-rule-actions .switch {
  margin-right: 3px;
}
.reminder-empty {
  color: var(--muted);
  font-size: 13px;
  margin: 0;
  padding: 10px 0;
}
.reminder-rules > .reminder-empty {
  padding: 24px;
  text-align: center;
}
.reminder-history summary {
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  padding-block: 3px;
}
.reminder-history summary span {
  margin-left: 8px;
  font-size: 12px;
  font-weight: 400;
  color: var(--muted);
}
.reminder-history .reminder-footnote {
  margin-top: 7px;
}
.reminder-history .failed,
.reminder-history .reminder-load-error {
  color: var(--danger);
}
.reminder-history ol {
  max-height: 280px;
  overflow: auto;
}
.reminder-history li {
  grid-template-columns: 140px minmax(0, 1fr) auto;
  font-size: 12px;
}
.reminder-history strong {
  font-weight: 500;
  overflow-wrap: anywhere;
}
.reminder-history p {
  line-height: 1.6;
  overflow-wrap: anywhere;
  margin: 3px 0 0;
  user-select: text;
}
.reminder-history ol,
.reminder-upcoming ol {
  list-style: none;
  margin: 0;
  padding: 0;
}
.reminder-upcoming li {
  grid-template-columns: 140px minmax(100px, 1fr) minmax(80px, 1fr);
}
.reminder-history li,
.reminder-upcoming li {
  display: grid;
  align-items: center;
  gap: 14px;
  padding: 13px 0;
  border-bottom: 1px solid var(--border);
}
.reminder-history time,
.reminder-upcoming time {
  font-size: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.reminder-upcoming strong,
.reminder-upcoming li > span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12px;
  font-weight: 400;
}
.reminder-upcoming li > span {
  color: var(--muted);
}
.reminder-footnote {
  font-size: 12px;
  line-height: 1.8;
  color: var(--muted);
  margin: 0;
}
.reminder-load-error {
  color: var(--danger);
  font-size: 12px;
}
@media (max-width: 1100px) {
  .reminder-content {
    padding: 24px;
  }
  .notification-status {
    flex-wrap: wrap;
  }
  .notification-actions {
    margin-left: auto;
  }
}
</style>
