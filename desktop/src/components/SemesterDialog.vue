<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { Check, FolderOpen, ListMinus, Pencil, Plus } from 'lucide-vue-next';
import type { SemesterLibrary, Snapshot } from '../../shared/api';
import { useUnsavedCloseGuard } from '../composables/useUnsavedCloseGuard';
import { useLibrary } from '../stores/library';
import { useSemesters } from '../stores/semesters';
import Modal from './Modal.vue';

const api = window.teachshelf;
const store = useLibrary();
const semesters = useSemesters();
const workspace = store.workspaceID!;
const editing = ref<SemesterLibrary | null>();
const name = ref('');
const input = ref<HTMLInputElement>();
const pending = ref(false);
const error = ref('');
const disabled = computed(() => pending.value || semesters.loading || !!store.busy);
const dirty = () =>
  editing.value !== undefined && name.value.trim() !== (editing.value?.name ?? '');
useUnsavedCloseGuard(() => dirty() || pending.value);

async function edit(item: SemesterLibrary | null) {
  error.value = '';
  editing.value = item;
  name.value = item?.name ?? '';
  await nextTick();
  input.value?.select();
}
async function cancel() {
  if (pending.value) return;
  if (dirty() && !(await store.confirm('放弃修改？', '未保存的学期名称将丢失。', '放弃修改')))
    return;
  if (editing.value === undefined) semesters.visible = false;
  else editing.value = undefined;
  error.value = '';
}
async function perform(action: () => Promise<void>) {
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
    semesters.visible = false;
    await store.navigate('today');
    store.status = '已切换学期';
  }
}
function switchTo(item: SemesterLibrary) {
  void perform(() => activate(() => api.switchSemesterLibrary(item.id, workspace)));
}
function save() {
  const item = editing.value;
  const title = name.value.trim();
  if (!dirty() || !title) return;
  void perform(async () => {
    if (!item) return activate(() => api.createSemesterLibrary(title, workspace));
    const result = await api.renameSemesterLibrary(item.id, title, workspace);
    if (store.workspaceID === workspace) semesters.items = result;
    editing.value = undefined;
  });
}
function forget(item: SemesterLibrary) {
  void perform(async () => {
    if (
      !(await store.confirm(
        '从列表移除学期？',
        '「' +
          item.name +
          '」的资料库会保留在原位置。以后可通过“打开已有资料库”重新添加。\n' +
          item.root,
        '从列表移除',
      ))
    )
      return;
    const result = await api.forgetSemesterLibrary(item.id, workspace);
    if (store.workspaceID === workspace) semesters.items = result;
  });
}
function openExisting() {
  void perform(async () => {
    if (await store.chooseLibrary(false)) semesters.visible = false;
  });
}
</script>

<template>
  <Modal
    :title="editing === undefined ? '切换学期' : editing ? '重命名学期' : '新建学期'"
    :width="540"
    @close="cancel"
  >
    <div v-if="editing === undefined" class="term-picker">
      <p>每个学期使用独立资料库。切换后，只有当前学期的提醒会生效。</p>
      <div class="term-list" :aria-busy="semesters.loading">
        <div
          v-for="term in semesters.items"
          :key="term.id"
          class="term"
          :class="{ current: term.id === semesters.current?.id }"
        >
          <div class="term-info">
            <strong :title="term.name">{{ term.name }}</strong>
            <span :title="term.root" dir="rtl"
              ><bdi dir="ltr">{{ term.root }}</bdi></span
            >
          </div>
          <button
            class="icon-button"
            :aria-label="'重命名 ' + term.name"
            title="重命名学期"
            :disabled="disabled"
            @click="edit(term)"
          >
            <Pencil :size="15" />
          </button>
          <span v-if="term.id === semesters.current?.id" class="current-badge"
            ><Check :size="15" />当前</span
          >
          <template v-else>
            <button
              class="icon-button"
              :aria-label="'从列表移除 ' + term.name"
              title="从列表移除，保留资料库"
              :disabled="disabled"
              @click="forget(term)"
            >
              <ListMinus :size="17" />
            </button>
            <button
              :aria-label="'切换到 ' + term.name"
              :disabled="disabled"
              @click="switchTo(term)"
            >
              切换
            </button>
          </template>
        </div>
      </div>
      <button v-if="semesters.error" :disabled="disabled" @click="semesters.load()">
        重新加载
      </button>
      <div class="dialog-actions">
        <button :disabled="disabled" @click="openExisting">
          <FolderOpen :size="16" />打开已有资料库…
        </button>
        <span class="spacer" />
        <button class="primary" :disabled="disabled" @click="edit(null)">
          <Plus :size="16" />新建学期
        </button>
      </div>
    </div>
    <form v-else class="form-stack" @submit.prevent="save">
      <label
        >学期名称<input
          ref="input"
          v-model="name"
          maxlength="60"
          :disabled="disabled"
          placeholder="例如 2026 秋季"
      /></label>
      <p class="field-note">
        {{
          editing
            ? '只修改列表中的名称，文件位置保持不变。'
            : '将创建并打开一个空资料库。原学期的课程、资料、计划和聊天仍保留在原处。'
        }}
      </p>
      <div class="dialog-actions">
        <span class="spacer" />
        <button type="button" :disabled="disabled" @click="cancel">取消</button>
        <button class="primary" :disabled="disabled || !name.trim() || !dirty()">
          {{ editing ? '保存名称' : '创建并切换' }}
        </button>
      </div>
    </form>
    <p v-if="error || semesters.error" class="term-error" role="alert">
      {{ error || semesters.error }}
    </p>
  </Modal>
</template>
<style scoped>
.term-picker > p,
.term-info span {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}
.term-list {
  max-height: 44vh;
  overflow: auto;
  margin: 14px 0;
  border-radius: 10px;
  border: 1px solid var(--border);
}
.term {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 12px;
}
.term + .term {
  border-top: 1px solid var(--border);
}
.term.current {
  background: var(--selection);
}
.term-info {
  display: grid;
  gap: 4px;
  min-width: 0;
  flex: 1;
}
.term-info > * {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.current-badge {
  display: flex;
  align-items: center;
  gap: 4px;
  justify-content: center;
  width: 50px;
  color: var(--accent);
  font-weight: 600;
}
.term-error {
  color: var(--danger);
  overflow-wrap: anywhere;
  margin-top: 10px;
}
</style>
