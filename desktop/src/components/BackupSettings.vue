<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Archive, CheckCircle2, FolderPlus, History, TriangleAlert } from 'lucide-vue-next';
import type { BackupPreview, BackupResult, LibraryKind } from '../../shared/api';
import { useLibrary } from '../stores/library';
import { libraryKindLabels, useLibraryCatalog } from '../stores/library-catalog';
import { useUnsavedCloseGuard } from '../composables/useUnsavedCloseGuard';
import Modal from './Modal.vue';

const props = defineProps<{ active: boolean; saving: boolean }>();
const emit = defineEmits<{ restoring: [] }>();
const store = useLibrary(),
  catalog = useLibraryCatalog(),
  api = window.teachshelf;
const dates = ref<Record<string, string>>({});
const selected = ref<string[]>([]);
const results = ref<Record<string, BackupResult>>({});
const summary = ref('');
const preview = ref<BackupPreview>();
const restoring = ref(false),
  copying = ref(false);
const name = ref(''),
  kind = ref<LibraryKind>('general'),
  error = ref('');
const disabled = computed(() => !!store.busy || props.saving || restoring.value);
const allSelected = computed(() => selected.value.length === catalog.items.length);
const duplicate = computed(() =>
  catalog.items.some(
    (item) => item.name.toLowerCase() === name.value.trim().normalize('NFC').toLowerCase(),
  ),
);
const formatDate = (stamp: string) =>
  new Date(stamp).toLocaleString('zh-CN', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
function exclusions(item: BackupResult | BackupPreview) {
  return [
    item.missing && `${item.missing} 份资料缺失`,
    item.external && `${item.external} 份外部引用`,
    item.mounts && `${item.mounts} 个外部作业目录`,
  ]
    .filter(Boolean)
    .join(' · ');
}
useUnsavedCloseGuard(() => restoring.value || copying.value);
watch(
  () => catalog.current?.id,
  (id) => {
    selected.value = id ? [id] : [];
    results.value = {};
    summary.value = '';
    preview.value = undefined;
  },
  { immediate: true },
);
watch(
  () => catalog.items,
  (items) => {
    const available = new Set(items.map((i) => i.id));
    selected.value = selected.value.filter((id) => available.has(id));
  },
);
let request = 0;
async function loadDates() {
  const id = ++request;
  const values = await api.backupHistory().catch(() => ({}));
  if (id === request) dates.value = values;
}
watch(
  () => props.active,
  (active) => {
    if (active) void loadDates();
  },
  { immediate: true },
);

async function backup(batch: boolean) {
  const workspace = store.workspaceID;
  if (!workspace || disabled.value) return;
  copying.value = true;
  try {
    if (batch) {
      const ids = [...selected.value];
      const saved = await store.run(() => api.backupLibraries(ids, workspace), '批量备份结束');
      if (saved === null) store.status = '已取消备份';
      if (!saved) return;
      results.value = Object.fromEntries(saved.map((item) => [item.id, item]));
      const failed = saved.filter((r) => !!r.error).length;
      summary.value =
        `已备份 ${saved.length - failed} 个资料库` + (failed ? `，${failed} 个失败` : '');
      store.status = summary.value;
    } else {
      const result = await store.run(() => api.backupLibrary(), '资料库备份完成');
      if (result === null) store.status = '已取消备份';
      if (!result) return;
      results.value = {};
      store.status = summary.value = '备份已保存到 ' + result;
    }
    await loadDates();
  } finally {
    copying.value = false;
  }
}

async function choose(asCopy: boolean) {
  const snapshot = store.snapshot;
  if (!snapshot || disabled.value || !(await store.requestSwitch())) return;
  emit('restoring');
  if (asCopy) {
    const result = await store.run(() => api.previewBackup(snapshot.workspaceID), '已读取备份');
    if (result === null) store.status = '已取消还原备份';
    if (!result) return;
    preview.value = result;
    error.value = '';
    kind.value = result.kind;
    const base = result.name.replace(/[\x00-\x1f\x7f]/g, '').trim();
    const prefix = (base.length > 51 ? '资料库' : base) + ' 副本';
    name.value = prefix;
    for (let i = 2; duplicate.value; i++) name.value = prefix + ' ' + i;
    return;
  }
  const result = await store.run(
    () => api.restoreLibrary({ root: snapshot.root, revision: snapshot.revision }),
    '还原备份操作已结束',
    false,
  );
  if (result) {
    store.accept(result);
    store.status = '资料库已恢复，恢复前内容保留在 History';
  } else if (result === null) store.status = '已取消还原备份';
}
async function restoreCopy() {
  const workspace = store.workspaceID;
  const token = preview.value?.token;
  if (!workspace || !token || disabled.value || !name.value.trim() || duplicate.value) return;
  restoring.value = true;
  error.value = '';
  try {
    const result = await store.run(
      async () => {
        try {
          return await api.restoreLibraryCopy(token, name.value.trim(), kind.value, workspace);
        } catch (cause) {
          error.value = (cause instanceof Error ? cause.message : String(cause)).replace(
            /^Error invoking remote method '[^']+': (?:Error: )?/,
            '',
          );
        }
      },
      '还原备份操作已结束',
      false,
    );
    if (result) {
      store.accept(result);
      preview.value = undefined;
      store.status = '已还原为新资料库，原库保留在列表中';
    }
  } finally {
    restoring.value = false;
  }
}
function closePreview() {
  if (!restoring.value) preview.value = undefined;
}
</script>

<template>
  <section v-show="active" class="settings-section">
    <h2><Archive :size="19" />资料库备份</h2>
    <div class="settings-card backup-list">
      <div class="setting-row">
        <div>
          <strong>选择资料库</strong>
          <p>每个库单独保存一份备份，包含课程、资料、作业、计划和聊天。</p>
        </div>
        <button
          class="text-button"
          :disabled="disabled || !catalog.items.length"
          @click="selected = allSelected ? [] : catalog.items.map((item) => item.id)"
        >
          {{ allSelected && catalog.items.length ? '取消全选' : '全选' }}
        </button>
      </div>
      <div class="choices" role="group" aria-label="选择要备份的资料库">
        <label v-for="item in catalog.items" :key="item.id" class="library-choice">
          <input
            type="checkbox"
            v-model="selected"
            :value="item.id"
            :disabled="disabled"
            :aria-label="item.name"
          />
          <span class="library-name" :title="item.root">{{ item.name }}</span>
          <span class="muted">{{ libraryKindLabels[item.kind] }}</span>
          <span class="muted">{{
            dates[item.id] ? '上次备份 ' + formatDate(dates[item.id]) : '暂无备份记录'
          }}</span>
          <span v-if="results[item.id]?.error" class="outcome danger-text">
            <TriangleAlert :size="14" />{{ results[item.id].error }}
          </span>
          <span v-else-if="results[item.id]?.path" class="outcome muted">
            <CheckCircle2 :size="14" />
            <span
              >{{ results[item.id].path }}<br v-if="exclusions(results[item.id])" />{{
                exclusions(results[item.id])
              }}</span
            >
          </span>
        </label>
      </div>
      <p v-if="catalog.error" class="danger-text wrap">{{ catalog.error }}</p>
      <div class="setting-row">
        <div>
          <strong>{{ copying ? '正在备份…' : '已选 ' + selected.length + ' 个资料库' }}</strong>
          <p>外部引用与挂载目录只保留路径，请单独备份对应文件。</p>
        </div>
        <button
          class="primary"
          :disabled="disabled || !selected.length || catalog.loading"
          @click="backup(true)"
        >
          <Archive :size="16" />备份所选…
        </button>
      </div>
      <p v-if="summary" class="field-note wrap" role="status">{{ summary }}</p>
    </div>
    <div class="settings-card restore-list">
      <div class="setting-row">
        <div>
          <strong>还原为新资料库</strong>
          <p>预览备份后创建独立副本，保留当前资料库及备份原件。</p>
        </div>
        <button :disabled="disabled" @click="choose(true)">
          <FolderPlus :size="16" />还原为新库…
        </button>
      </div>
      <div class="setting-row">
        <div>
          <strong>还原备份</strong>
          <p>
            替换「{{ catalog.current?.name }}」的课程、资料、计划和聊天。原内容保留在 History 中。
          </p>
        </div>
        <button @click="choose(false)" :disabled="disabled"><History :size="16" />还原备份…</button>
      </div>
      <p class="field-note">可选择单个资料库的备份文件夹、升级副本或原版备份包。</p>
    </div>
    <div class="setting-row direct-copy">
      <div>
        <strong>保存完整资料库副本</strong>
        <p>仅复制当前资料库，可直接用「打开已有资料库」打开副本。</p>
      </div>
      <button @click="backup(false)" :disabled="disabled">
        <Archive :size="16" />备份完整资料库…
      </button>
    </div>
    <Teleport to="body">
      <Modal v-if="preview" title="还原为新资料库" :width="510" @close="closePreview">
        <form class="form-stack" @submit.prevent="restoreCopy">
          <div class="source">
            <strong>来源 · {{ preview.name }}</strong>
            <p>
              {{ preview.courses }} 门课程 · {{ preview.materials }} 份资料 ·
              {{ preview.tasks }} 项计划
            </p>
            <p v-if="preview.createdAt" class="field-note">
              备份于 {{ formatDate(preview.createdAt) }}
            </p>
            <p class="field-note wrap">{{ preview.path }}</p>
            <p v-if="exclusions(preview)" class="danger-text">
              {{ exclusions(preview) }}。缺失和外部文件不会复制。
            </p>
          </div>
          <label
            >新资料库名称<input v-model="name" required maxlength="60" :disabled="disabled"
          /></label>
          <label
            >资料库类型
            <select v-model="kind" v-choice :disabled="disabled">
              <option v-for="(label, value) in libraryKindLabels" :value="value" :key="value">
                {{ label }}
              </option>
            </select>
          </label>
          <p class="field-note wrap">
            保留「{{ catalog.current?.name }}」，还原成功后打开新资料库。
          </p>
          <p v-if="error || duplicate" class="danger-text wrap" role="alert">
            {{ duplicate ? '资料库名称已存在，请更换名称' : error }}
          </p>
          <div class="dialog-actions">
            <button type="button" :disabled="restoring" @click="closePreview">取消</button>
            <button class="primary" :disabled="disabled || duplicate || !name.trim()">
              {{ restoring ? '正在还原…' : '还原并打开' }}
            </button>
          </div>
        </form>
      </Modal>
    </Teleport>
  </section>
</template>

<style scoped>
.backup-list,
.restore-list {
  margin-bottom: 16px;
}
.choices {
  margin: 14px 0;
  border-block: 1px solid var(--border);
}
.library-choice {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  column-gap: 12px;
  row-gap: 6px;
  padding: 12px 0;
  cursor: pointer;
}
.library-choice + .library-choice,
.restore-list .setting-row + .setting-row {
  border-top: 1px solid var(--border);
}
.library-name {
  overflow-wrap: anywhere;
  font-weight: 500;
}
.muted,
.outcome {
  font-size: 11px;
}
.outcome {
  grid-column: 2 / -1;
  display: flex;
  gap: 5px;
  align-items: flex-start;
  overflow-wrap: anywhere;
  user-select: text;
}
.outcome svg {
  flex-shrink: 0;
}
.outcome.muted svg {
  color: var(--accent);
}
.setting-row > button {
  flex-shrink: 0;
}
.restore-list .setting-row + .setting-row {
  margin-top: 14px;
  padding-top: 14px;
}
.direct-copy {
  padding: 0 4px;
}
.source {
  background: var(--surface);
  border-radius: 10px;
  padding: 14px;
  overflow-wrap: anywhere;
  user-select: text;
}
.source p {
  margin-top: 5px;
}
</style>
