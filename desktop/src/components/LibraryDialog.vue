<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import {
  Check,
  FolderOpen,
  GraduationCap,
  LibraryBig,
  ListMinus,
  Pencil,
  Plus,
} from 'lucide-vue-next';
import type {
  LibraryEntry,
  LibraryKind,
  Snapshot,
  SemesterStatus,
  SemesterSetup,
} from '../../shared/api';
import { useUnsavedCloseGuard } from '../composables/useUnsavedCloseGuard';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';
import { libraryKindLabels, useLibraryCatalog } from '../stores/library-catalog';
import Modal from './Modal.vue';

const api = window.teachshelf;
const store = useLibrary();
const ui = useWorkspaceUI();
const catalog = useLibraryCatalog();
const workspace = store.workspaceID!;
const editing = ref<LibraryEntry | null>();
const name = ref('');
const kind = ref<LibraryKind>('general');
const status = ref<SemesterStatus>('normal');
const monday = ref('');
const weekCount = ref(20);
const schedule = ref<SemesterSetup['schedule']>('none');
const inheritPreferences = ref(false);
const importAfterCreation = ref(false);
const primary = computed(() => catalog.items.find((entry) => entry.currentSemester));
const priorSchedule = computed(() =>
  store.state.timetableTerms.find(
    (term) => Array.isArray(term.sectionTimes) && term.sectionTimes.length,
  ),
);
function initialStatus(item?: LibraryEntry | null): SemesterStatus {
  if (!item && !primary.value) return 'current';
  return item?.archived ? 'archived' : item?.currentSemester ? 'current' : 'normal';
}
const input = ref<HTMLInputElement>();
const pending = ref(false);
const error = ref('');
const disabled = computed(() => pending.value || catalog.loading || !!store.busy);
const dirty = computed(
  () =>
    editing.value !== undefined &&
    (name.value.trim() !== (editing.value?.name ?? '') ||
      kind.value !== (editing.value?.kind ?? 'general') ||
      (kind.value === 'semester' && status.value !== initialStatus(editing.value))),
);
useUnsavedCloseGuard(() => dirty.value || pending.value);

async function edit(item: LibraryEntry | null) {
  error.value = '';
  editing.value = item;
  name.value = item?.name ?? '';
  kind.value = item?.kind ?? 'general';
  status.value = initialStatus(item);
  monday.value = '';
  weekCount.value = 20;
  schedule.value = 'none';
  inheritPreferences.value = false;
  importAfterCreation.value = false;
  await nextTick();
  input.value?.select();
}
async function cancel() {
  if (pending.value) return;
  if (
    dirty.value &&
    !(await store.confirm('放弃修改？', '资料库名称和类型的修改尚未保存。', '放弃修改'))
  )
    return;
  if (editing.value === undefined) catalog.visible = false;
  else editing.value = undefined;
  error.value = '';
}
async function perform(action: () => Promise<unknown>) {
  if (disabled.value || workspace !== store.workspaceID) return;
  pending.value = true;
  error.value = '';
  try {
    await action();
  } catch (cause) {
    error.value = (cause instanceof Error ? cause.message : String(cause)).replace(
      /^Error invoking remote method '[^']+': (?:Error: )?/,
      '',
    );
  } finally {
    pending.value = false;
  }
}
async function activate(open: () => Promise<Snapshot>) {
  if (!(await store.requestSwitch()) || store.workspaceID !== workspace) return;
  const next = await open();
  store.accept(next);
  if (store.workspaceID === next.workspaceID) {
    catalog.visible = false;
    store.status = '已切换资料库';
    return next;
  }
}
function switchTo(item: LibraryEntry) {
  void perform(() => activate(() => api.switchLibrary(item.id, workspace)));
}
function save() {
  const item = editing.value;
  const title = name.value.trim();
  const type = kind.value;
  if (!dirty.value || !title) return;
  void perform(async () => {
    const mode = type === 'semester' ? status.value : 'normal';
    if (mode === 'current' && primary.value && primary.value.id !== item?.id) {
      if (
        !(await store.confirm(
          '更换当前学期？',
          '「' +
            primary.value.name +
            '」将停止跨库截止提醒，改为持续提醒「' +
            title +
            '」的截止事项。',
          '更换当前学期',
        ))
      )
        return;
    }
    if (!item) {
      const setup =
        type === 'semester'
          ? {
              current: mode === 'current',
              monday: monday.value || undefined,
              weekCount: weekCount.value,
              schedule: schedule.value,
              inheritPreferences: inheritPreferences.value,
            }
          : undefined;
      const shouldImport = setup && importAfterCreation.value;
      const opened = await activate(() => api.createLibrary(title, type, workspace, setup));
      if (
        opened &&
        shouldImport &&
        (await ui.openSchedule('week')) &&
        store.workspaceID === opened.workspaceID
      ) {
        const imported = await store.run(() => api.importTimetable());
        if (imported && store.workspaceID === opened.workspaceID) {
          store.accept(imported.snapshot);
          ui.timetableTermID = imported.summary.termID;
          store.status = '已导入 ' + imported.summary.meetingsImported + ' 个上课时段';
        }
      }
      return;
    }
    if (mode === 'archived' && !item.archived) {
      const summary =
        item.id === catalog.current?.id ? archiveSummary() : '可先切换到该库，核对待交作业并备份。';
      if (
        !(await store.confirm(
          '归档「' + item.name + '」？',
          summary + '\n归档会暂停此库的全部提醒。资料仍可编辑，可随时恢复学期。',
          '归档学期',
        ))
      )
        return;
    } else if (item.currentSemester && mode === 'normal') {
      if (
        !(await store.confirm(
          '取消当前学期？',
          '切换到其他资料库后，「' + item.name + '」将停止发送截止提醒。',
          '取消指定',
        ))
      )
        return;
    }
    const result = await api.updateLibrary(item.id, title, type, workspace, mode);
    if (store.workspaceID === workspace) catalog.items = result;
    editing.value = undefined;
  });
}
function archiveSummary() {
  const { tasks, materials, courses } = store.state;
  const pending = tasks.filter(
    (task) =>
      task.kind === '作业' &&
      task.completionRequired !== false &&
      task.completedAt == null &&
      task.cancelledAt == null &&
      task.archivedAt == null,
  );
  return (
    '未结束的作业计划 ' +
    pending.length +
    ' 项（重复计划按组计），未归档课程 ' +
    courses.filter((c) => !c.isArchived).length +
    ' 门，标记缺失的资料 ' +
    materials.filter((m) => m.isMissing).length +
    ' 份。'
  );
}
function forget(item: LibraryEntry) {
  void perform(async () => {
    if (
      !(await store.confirm(
        '从列表移除资料库？',
        '「' +
          item.name +
          '」及其所有文件会保留在原位置。' +
          (item.currentSemester ? '移除后将停止跨库提醒。' : '') +
          '以后可通过“打开已有资料库”重新添加。\n' +
          item.root,
        '从列表移除',
      ))
    )
      return;
    const result = await api.forgetLibrary(item.id, workspace);
    if (store.workspaceID === workspace) catalog.items = result;
  });
}
function openExisting() {
  void perform(async () => {
    if (await store.chooseLibrary(false)) catalog.visible = false;
  });
}
</script>

<template>
  <Modal
    :title="editing === undefined ? '切换资料库' : editing ? '编辑资料库' : '新建资料库'"
    :width="550"
    @close="cancel"
  >
    <div v-if="editing === undefined" class="library-picker">
      <p class="field-note">
        {{
          primary
            ? '切换到其他库后，「' + primary.name + '」仍按设置发送截止提醒。'
            : '编辑学期资料库可指定当前学期，切换资料库后也能收到该学期的截止提醒。'
        }}
      </p>
      <div v-if="catalog.items.length" class="library-list" :aria-busy="catalog.loading">
        <div
          v-for="item in catalog.items"
          :key="item.id"
          class="library-row"
          :class="{ current: item.id === catalog.current?.id }"
        >
          <component
            :is="item.id === catalog.current?.id ? 'div' : 'button'"
            class="library-entry"
            :aria-label="item.id === catalog.current?.id ? undefined : '切换到 ' + item.name"
            :title="item.name + '\n' + item.root"
            :disabled="item.id !== catalog.current?.id && disabled"
            @click="item.id !== catalog.current?.id && switchTo(item)"
          >
            <GraduationCap v-if="item.kind === 'semester'" :size="21" />
            <LibraryBig v-else :size="21" />
            <span class="library-info">
              <span class="entry-heading">
                <strong>{{ item.name }}</strong>
                <small>{{ libraryKindLabels[item.kind] }}</small>
                <small v-if="item.currentSemester" class="pinned">当前学期</small>
                <small v-if="item.archived">已归档</small>
              </span>
              <span class="library-path" dir="rtl"
                ><bdi dir="ltr">{{ item.root }}</bdi></span
              >
            </span>
            <span v-if="item.id === catalog.current?.id" class="switch-label"
              ><Check :size="15" />已打开</span
            >
            <span v-else class="switch-label">切换</span>
          </component>
          <button
            class="icon-button"
            :aria-label="'编辑 ' + item.name"
            title="编辑名称、类型与学期状态"
            :disabled="disabled"
            @click="edit(item)"
          >
            <Pencil :size="15" />
          </button>
          <button
            v-if="item.id !== catalog.current?.id"
            class="icon-button"
            :aria-label="'从列表移除 ' + item.name"
            title="从列表移除，保留资料库"
            :disabled="disabled"
            @click="forget(item)"
          >
            <ListMinus :size="17" />
          </button>
        </div>
      </div>
      <button v-if="catalog.error" :disabled="disabled" @click="catalog.load()">重新加载</button>
      <p v-if="error || catalog.error" class="library-error" role="alert">
        {{ error || catalog.error }}
      </p>
      <div class="dialog-actions">
        <button :disabled="disabled" @click="openExisting">
          <FolderOpen :size="16" />打开已有资料库…
        </button>
        <span class="spacer" />
        <button class="primary" :disabled="disabled" @click="edit(null)">
          <Plus :size="16" />新建资料库
        </button>
      </div>
    </div>
    <form v-else class="form-stack" @submit.prevent="save">
      <label
        >资料库名称<input
          ref="input"
          v-model="name"
          maxlength="60"
          :disabled="disabled"
          :placeholder="kind === 'semester' ? '例如 2026 秋季' : '例如 研究资料'"
      /></label>
      <fieldset class="kind-picker" :disabled="disabled">
        <legend>资料库类型</legend>
        <div>
          <label v-for="(label, value) in libraryKindLabels" :key="value">
            <input v-model="kind" type="radio" name="kind" :value="value" :aria-label="label" />
            <span>
              <strong>{{ label }}</strong>
              <small>{{
                value === 'semester' ? '切换后查看今日概览' : '切换后查看全部资料'
              }}</small>
            </span>
          </label>
        </div>
      </fieldset>
      <template v-if="kind === 'semester'">
        <template v-if="!editing">
          <div class="form-row">
            <label
              >第一周周一（可稍后设置）<input
                v-model="monday"
                type="date"
                min="1900-01-01"
                max="9999-12-31"
                :disabled="disabled"
            /></label>
            <label
              >教学周数<input
                v-model.number="weekCount"
                type="number"
                required
                min="1"
                max="60"
                :disabled="disabled"
            /></label>
          </div>
          <label
            >节次作息
            <select v-choice v-model="schedule" :disabled="disabled">
              <option value="none">稍后设置</option>
              <option value="undergraduate">本科作息（11 节）</option>
              <option v-if="priorSchedule" value="inherit">
                沿用「{{ priorSchedule.name }}」的作息
              </option>
            </select>
          </label>
          <label class="check-label"
            ><input
              type="checkbox"
              v-model="inheritPreferences"
              :disabled="disabled"
            />沿用当前库的外观及通用计划提醒规则</label
          >
          <label class="check-label"
            ><input type="checkbox" v-model="importAfterCreation" :disabled="disabled" />创建后导入
            JSON 课表</label
          >
          <label class="check-label"
            ><input
              type="checkbox"
              v-model="status"
              true-value="current"
              false-value="normal"
              :disabled="disabled"
            />设为当前学期</label
          >
        </template>
        <label v-else
          >学期状态
          <select v-choice v-model="status" aria-label="学期状态" :disabled="disabled">
            <option value="current">当前学期</option>
            <option value="normal">{{ editing.archived ? '恢复学期' : '仅打开时提醒' }}</option>
            <option value="archived">归档学期</option>
          </select>
        </label>
        <p class="field-note">
          {{
            status === 'current'
              ? '应用运行时，切换到其他资料库后仍会检查此库的截止提醒。'
              : status === 'archived'
                ? '暂停此库所有提醒，保留课程、计划和文件。'
                : '仅在打开此资料库时检查提醒。'
          }}
        </p>
      </template>
      <p v-else class="field-note">
        {{
          editing
            ? '名称和类型只保存在本机。更改类型会保留全部内容和文件位置。'
            : '两种类型都支持课程、计划和提醒。新资料库将从空库开始。'
        }}
      </p>
      <p v-if="error" class="library-error" role="alert">{{ error }}</p>
      <div class="dialog-actions">
        <span class="spacer" />
        <button type="button" :disabled="disabled" @click="cancel">取消</button>
        <button class="primary" :disabled="disabled || !name.trim() || !dirty">
          {{ editing ? '保存修改' : '创建并切换' }}
        </button>
      </div>
    </form>
  </Modal>
</template>

<style scoped>
.library-list {
  max-height: 44vh;
  overflow: auto;
  margin: 14px 0;
  border-radius: 10px;
  border: 1px solid var(--border);
}
.entry-heading small {
  flex-shrink: 0;
}
.entry-heading .pinned {
  color: var(--accent);
  font-weight: 600;
}
.field-note {
  overflow-wrap: anywhere;
}
.library-row {
  display: flex;
  align-items: center;
  padding-right: 8px;
}
.library-row + .library-row {
  border-top: 1px solid var(--border);
}
.library-row.current {
  background: var(--selection);
  padding-right: 37px;
}
.library-entry {
  display: flex;
  gap: 10px;
  align-items: center;
  text-align: left;
  min-width: 0;
  flex: 1;
  padding: 13px 10px 13px 14px;
  border: 0;
  border-radius: 0;
  background: transparent;
}
.library-entry:focus-visible {
  outline-offset: -2px;
}
.library-entry > svg {
  color: var(--accent);
}
.library-info {
  display: grid;
  flex: 1;
  gap: 4px;
  min-width: 0;
}
.entry-heading {
  display: flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
}
.entry-heading strong,
.library-path {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.library-path,
small {
  color: var(--muted);
  font-size: 11px;
  white-space: nowrap;
}
.switch-label {
  display: flex;
  align-items: center;
  gap: 4px;
  justify-content: center;
  width: 58px;
  flex-shrink: 0;
  color: var(--accent);
  font-weight: 550;
  font-size: 12px;
}
.kind-picker {
  border: 0;
  margin: 0;
  padding: 0;
}
.kind-picker legend {
  font-size: 12px;
  padding: 0;
  margin-bottom: 8px;
}
.kind-picker > div {
  display: flex;
  gap: 12px;
}
.kind-picker label {
  flex: 1;
  flex-direction: row;
  align-items: center;
  padding: 12px;
  gap: 10px;
  cursor: pointer;
  border: 1px solid var(--border);
  border-radius: 8px;
}
.kind-picker label:has(input:checked) {
  border-color: var(--accent);
  background: var(--selection);
}
.kind-picker input[type='radio'] {
  accent-color: var(--accent);
  flex: 0 0 15px;
  height: 15px;
  min-height: 0;
  padding: 0;
}
.kind-picker span {
  display: grid;
  gap: 5px;
}
.library-error {
  color: var(--danger);
  overflow-wrap: anywhere;
}
</style>
