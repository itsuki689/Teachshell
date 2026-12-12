<script setup lang="ts">
import { ref, watch, computed, onUnmounted, nextTick } from 'vue';
import {
  Folder,
  File,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Link,
  ArrowLeft,
  Pencil,
  Search,
  Copy,
} from 'lucide-vue-next';
import type { HomeworkEntry, HomeworkListing } from '../../shared/api';
import AppSymbol from '../components/AppSymbol.vue';
import { useLibrary } from '../stores/library';
import Modal from '../components/Modal.vue';
import HomeworkActions from '../components/HomeworkActions.vue';
import type { HomeworkAction } from '../components/HomeworkActions.vue';
const api = window.teachshelf,
  store = useLibrary(),
  course = ref(store.homeworkCourse ?? ''),
  relative = ref(''),
  listing = ref<HomeworkListing>(),
  editing = ref<HomeworkEntry | null | undefined>(undefined),
  name = ref('');
const loading = ref(false),
  query = ref(''),
  selected = ref<string[]>([]),
  anchor = ref(''),
  cursor = ref(''),
  dropActive = ref(false),
  contextMenu = ref<{ x: number; y: number }>(),
  grid = ref<HTMLElement>();
const entries = computed(() =>
  (listing.value?.entries ?? []).filter((entry) =>
    entry.name.toLocaleLowerCase().includes(query.value.toLocaleLowerCase()),
  ),
);
const chosen = computed(() =>
  entries.value.filter((item) => selected.value.includes(item.relativePath)),
);
function clearSelection() {
  selected.value = [];
  anchor.value = cursor.value = '';
  contextMenu.value = undefined;
}
function select(entry: HomeworkEntry, event: MouseEvent) {
  if (loading.value || store.busy) return;
  contextMenu.value = undefined;
  const key = entry.relativePath;
  if (event.shiftKey && anchor.value) {
    const paths = entries.value.map((item) => item.relativePath),
      start = paths.indexOf(anchor.value),
      end = paths.indexOf(key);
    selected.value =
      start < 0 ? [key] : paths.slice(Math.min(start, end), Math.max(start, end) + 1);
  } else if (event.metaKey || event.ctrlKey) {
    selected.value = selected.value.includes(key)
      ? selected.value.filter((path) => path !== key)
      : [...selected.value, key];
    anchor.value = key;
  } else {
    selected.value = [key];
    anchor.value = key;
  }
  cursor.value = key;
}
function showContext(event: MouseEvent, entry: HomeworkEntry) {
  if (loading.value || store.busy) return;
  if (!selected.value.includes(entry.relativePath)) {
    selected.value = [entry.relativePath];
    cursor.value = anchor.value = entry.relativePath;
  }
  contextMenu.value = { x: event.clientX, y: event.clientY };
}
async function openItems(items = chosen.value) {
  contextMenu.value = undefined;
  if (items.length === 1 && items[0].isDirectory) return go(items[0].relativePath);
  const target = location();
  for (const item of items) {
    if (!sameLocation(target)) return;
    await store.run(() => api.openHomework(target.course || undefined, item.relativePath));
  }
}
function guard() {
  return { root: store.snapshot!.root, revision: store.snapshot!.revision };
}
async function copyPaths(paths = chosen.value.map((entry) => entry.relativePath)) {
  contextMenu.value = undefined;
  if (!paths.length || !store.snapshot) return;
  const target = location(),
    expected = guard();
  await store.read(
    () => api.copyHomeworkPaths(target.course || undefined, paths, expected),
    '作业路径已复制',
  );
}
async function act(action: HomeworkAction) {
  if (action === 'copy') return copyPaths();
  if (action === 'open') return openItems();
  contextMenu.value = undefined;
  const target = location();
  for (const item of chosen.value) {
    if (!sameLocation(target)) return;
    await store.read(() => api.revealHomework(target.course || undefined, item.relativePath));
  }
}
async function key(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    editing.value !== undefined ||
    contextMenu.value ||
    loading.value ||
    store.busy
  )
    return;
  const target = event.target as HTMLElement;
  if (target.closest('input,textarea,select,[contenteditable="true"],[role="menu"]')) return;
  if ((event.metaKey || event.ctrlKey) && event.key === 'ArrowUp') {
    event.preventDefault();
    if (relative.value) await go(crumbs.value.slice(0, -1).join('/'));
    return;
  }
  if (!target.closest('.homework-row') && target !== grid.value) return;
  if (target.closest('.homework-actions')) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
    event.preventDefault();
    selected.value = entries.value.map((item) => item.relativePath);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    clearSelection();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    await openItems();
  } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault();
    const entry =
      entries.value.find((item) => item.relativePath === cursor.value) ?? chosen.value[0];
    if (entry) {
      const rect = target.getBoundingClientRect();
      showContext({ clientX: rect.left + 20, clientY: rect.bottom } as MouseEvent, entry);
    }
  } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    const items = entries.value;
    if (!items.length) return;
    const previous = items.findIndex((item) => item.relativePath === cursor.value);
    const index =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : Math.max(
              0,
              Math.min(items.length - 1, previous + (event.key === 'ArrowDown' ? 1 : -1)),
            );
    const item = items[index];
    if (!event.shiftKey || !anchor.value)
      anchor.value = previous < 0 ? item.relativePath : items[previous].relativePath;
    select(item, { shiftKey: event.shiftKey, metaKey: false, ctrlKey: false } as MouseEvent);
    await nextTick();
    const row = grid.value?.querySelectorAll<HTMLElement>('.homework-row')[index];
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }
}
function dragOver(event: DragEvent) {
  event.preventDefault();
  const accept =
    !!event.dataTransfer?.types.includes('Files') &&
    !loading.value &&
    !!listing.value &&
    !store.busy;
  dropActive.value = accept;
  if (event.dataTransfer) event.dataTransfer.dropEffect = accept ? 'copy' : 'none';
}
function leaveDrop(event: DragEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node))
    dropActive.value = false;
}
async function drop(event: DragEvent) {
  event.preventDefault();
  event.stopPropagation();
  dropActive.value = false;
  if (loading.value || !listing.value || store.busy || !store.snapshot) return;
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (!files.length) return;
  const target = location(),
    expected = guard();
  const result = await store.run(() =>
    api.importDroppedHomework(files, target.course || undefined, target.relative, expected),
  );
  if (result && sameLocation(target)) {
    await load();
    if (!sameLocation(target)) return;
    store.status = `已复制 ${result.imported} 份，跳过 ${result.skipped} 份`;
    if (result.errors.length) store.error = result.errors.join('\n');
  }
}
watch(query, () => {
  selected.value = selected.value.filter((path) =>
    entries.value.some((entry) => entry.relativePath === path),
  );
  contextMenu.value = undefined;
});
function modified(value: number) {
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
function fileType(entry: HomeworkEntry) {
  return entry.isDirectory
    ? '文件夹'
    : entry.name.includes('.')
      ? entry.name.split('.').at(-1)?.toUpperCase()
      : '文件';
}
function fileSize(entry: HomeworkEntry) {
  return entry.isDirectory
    ? '—'
    : entry.size < 1024
      ? entry.size + ' B'
      : entry.size < 1048576
        ? (entry.size / 1024).toFixed(1) + ' KB'
        : (entry.size / 1048576).toFixed(1) + ' MB';
}
const mountedWorkspace = store.workspaceID;
let sequence = 0,
  active = true;
type Location = { workspace: string | undefined; course: string; relative: string };
let editingLocation: Location | undefined;
const location = (): Location => ({
  workspace: store.workspaceID,
  course: course.value,
  relative: relative.value,
});
const sameLocation = (value: Location) =>
  active &&
  value.workspace === store.workspaceID &&
  value.course === course.value &&
  value.relative === relative.value;
function closeEditor() {
  editing.value = undefined;
  editingLocation = undefined;
}
async function load() {
  if (!active || mountedWorkspace !== store.workspaceID) return;
  const request = ++sequence,
    target = location();
  listing.value = undefined;
  loading.value = true;
  try {
    const result = await store.read(
      () => api.listHomework(target.course || undefined, target.relative),
      '作业目录已读取',
      () => request === sequence && sameLocation(target),
    );
    if (result && request === sequence && sameLocation(target)) {
      listing.value = result;
      selected.value = selected.value.filter((path) =>
        entries.value.some((entry) => entry.relativePath === path),
      );
    }
    return !!result && request === sequence && sameLocation(target);
  } finally {
    if (active && request === sequence) loading.value = false;
  }
}
defineExpose({ refresh: load });
watch(
  course,
  () => {
    if (!active || mountedWorkspace !== store.workspaceID) return;
    relative.value = '';
    query.value = '';
    clearSelection();
    closeEditor();
    void load();
  },
  { immediate: true, flush: 'sync' },
);
watch(
  () => store.snapshot?.revision,
  () => {
    if (!active || mountedWorkspace !== store.workspaceID) return;
    if (course.value && !store.state.courses.some((item) => item.id === course.value))
      course.value = '';
    else void load();
  },
);
onUnmounted(() => {
  active = false;
  sequence++;
});
const crumbs = computed(() => relative.value.split('/').filter(Boolean));
const folderPath = computed(() => {
  const base = listing.value?.root;
  if (!base || !relative.value) return base;
  const separator = base.includes('\\') ? '\\' : '/';
  return base.replace(/[\\/]+$/, '') + separator + relative.value.split('/').join(separator);
});
async function go(value: string) {
  closeEditor();
  clearSelection();
  query.value = '';
  relative.value = value;
  await load();
}
async function importFiles(directories = false) {
  if (loading.value || !listing.value) return;
  const target = location();
  const result = await store.run(() =>
    api.importHomework(target.course || undefined, target.relative, directories),
  );
  if (result && sameLocation(target)) {
    await load();
    if (!sameLocation(target)) return;
    store.status = `已复制 ${result.imported} 份，跳过 ${result.skipped} 份`;
    if (result.errors.length) store.error = result.errors.join('\n');
  }
}
function edit(item?: HomeworkEntry) {
  if (loading.value || !listing.value) return;
  editingLocation = location();
  editing.value = item ?? null;
  name.value = item?.name ?? '';
}
async function save() {
  const item = editing.value,
    target = editingLocation;
  if (item === undefined || !target || !sameLocation(target) || loading.value) return;
  const result = await store.run(() =>
    item
      ? api.renameHomework(target.course || undefined, item.relativePath, name.value)
      : api.createHomeworkFolder(target.course || undefined, target.relative, name.value),
  );
  if (result && sameLocation(target) && editingLocation === target) {
    closeEditor();
    await load();
    if (item && sameLocation(target)) selected.value = [result.relativePath];
  }
}
async function mount(reset = false) {
  const target = location();
  if (
    reset &&
    !(await store.confirm(
      '恢复库内作业目录？',
      '外部作业文件保持原位置，之后显示课程内的作业目录。',
      '恢复默认',
    ))
  )
    return;
  if (!sameLocation(target)) return;
  const result = await store.run(() => api.mountHomework(target.course, reset));
  if (result && sameLocation(target)) {
    store.accept(result);
    relative.value = '';
    clearSelection();
    await load();
  }
}
</script>
<template>
  <section class="workspace homework-workspace" @keydown="key">
    <header class="workspace-header">
      <div class="heading-block">
        <h1>作业文件夹</h1>
        <p>题目、草稿与成果，像 Finder 一样整理。</p>
      </div>
      <div class="toolbar-controls">
        <button
          class="primary"
          :disabled="loading || !listing || !!store.busy"
          @click="importFiles()"
        >
          <AppSymbol name="import" :size="15" />导入文件
        </button>
        <button :disabled="loading || !listing || !!store.busy" @click="importFiles(true)">
          <FolderOpen :size="15" />导入文件夹
        </button>
      </div>
    </header>
    <div class="filter-bar">
      <select v-choice v-model="course" aria-label="作业所属课程">
        <option value="">未分类作业</option>
        <option v-for="c in store.state.courses" :key="c.id" :value="c.id">
          {{ c.name }}
        </option></select
      ><span class="spacer" /><button @click="load"><RefreshCw :size="15" />刷新</button
      ><button
        v-if="listing"
        @click="store.run(() => api.revealHomework(course || undefined, relative))"
      >
        <FolderOpen :size="15" />文件位置
      </button>
      <button :disabled="loading || !listing || !!store.busy" @click="copyPaths([relative])">
        <Copy :size="15" />复制文件夹路径
      </button>
      <button v-if="course" :disabled="loading" @click="mount()">
        <Link :size="15" />挂载目录
      </button>
      <button v-if="listing?.mounted" :disabled="loading" @click="mount(true)">恢复默认目录</button>
      <button :disabled="loading || !listing" @click="edit()">
        <FolderPlus :size="15" />新建文件夹
      </button>
    </div>
    <nav class="homework-crumb">
      <button
        class="icon-button"
        aria-label="上一级文件夹"
        :disabled="!relative"
        @click="go(crumbs.slice(0, -1).join('/'))"
      >
        <ArrowLeft :size="16" />
      </button>
      <button @click="go('')">
        {{ store.state.courses.find((c) => c.id === course)?.name || '公共作业' }}</button
      ><template v-for="(c, i) in crumbs" :key="i"
        ><span>/</span
        ><button @click="go(crumbs.slice(0, i + 1).join('/'))">{{ c }}</button></template
      ><span v-if="listing?.mounted" class="tag">外部挂载</span> <span class="spacer" /><label
        class="search-field"
        ><Search :size="15" /><input
          v-model="query"
          aria-label="搜索当前作业文件夹"
          placeholder="搜索当前文件夹"
      /></label>
    </nav>
    <div
      class="homework-list"
      ref="grid"
      role="grid"
      aria-label="作业项目"
      aria-multiselectable="true"
      tabindex="0"
      :class="{ 'drop-active': dropActive }"
      @dragover="dragOver"
      @dragleave="leaveDrop"
      @drop="drop"
    >
      <div class="homework-columns" aria-hidden="true">
        <span>名称</span><span>修改日期</span><span>类型</span><span>大小</span><span />
      </div>
      <div
        v-for="entry in entries"
        :key="entry.relativePath"
        class="homework-row"
        role="row"
        :aria-selected="selected.includes(entry.relativePath)"
        :data-homework-path="entry.relativePath"
        tabindex="-1"
        @click="select(entry, $event)"
        @contextmenu.prevent="showContext($event, entry)"
        @dblclick="openItems([entry])"
      >
        <button class="homework-entry" :aria-label="entry.name">
          <Folder v-if="entry.isDirectory" :size="21" /><File v-else :size="21" /><strong>{{
            entry.name
          }}</strong>
        </button>
        <span class="muted small">{{ modified(entry.modifiedAt) }}</span
        ><span class="muted small">{{ fileType(entry) }}</span
        ><span class="muted small">{{ fileSize(entry) }}</span>
        <div class="homework-actions" @click.stop @dblclick.stop @contextmenu.stop>
          <button class="icon-button" :aria-label="'重命名 ' + entry.name" @click="edit(entry)">
            <Pencil :size="15" /></button
          ><button
            class="icon-button"
            :aria-label="'显示 ' + entry.name"
            @click="store.run(() => api.revealHomework(course || undefined, entry.relativePath))"
          >
            <FolderOpen :size="16" />
          </button>
        </div>
      </div>
      <div v-if="loading" class="empty-state" role="status">正在读取作业目录…</div>
      <div v-else-if="listing && !entries.length" class="empty-state">
        <Folder :size="43" />
        <h2>{{ query ? '没有匹配的文件' : '目录里还没有文件' }}</h2>
        <p>将文件和文件夹拖到这里，或点击导入。</p>
      </div>
      <div v-if="dropActive" class="homework-drop-hint" aria-live="polite">
        松开以复制到当前作业目录
      </div>
    </div>
    <footer class="homework-location muted small">
      <span v-if="listing">{{
        selected.length ? `已选择 ${selected.length} 个项目` : `${entries.length} 个项目`
      }}</span
      ><span class="path-text" :title="folderPath">{{ folderPath }}</span>
    </footer>
    <HomeworkActions
      v-if="contextMenu"
      v-bind="contextMenu"
      :count="chosen.length"
      @action="act"
      @close="contextMenu = undefined"
    />
    <Modal
      v-if="editing !== undefined"
      :title="editing ? '重命名' : '新建作业文件夹'"
      @close="closeEditor"
      ><form class="form-stack" @submit.prevent="save">
        <label>名称<input v-model="name" required maxlength="255" /></label>
        <div class="dialog-actions">
          <span class="spacer" /><button type="button" @click="closeEditor">取消</button
          ><button class="primary" :disabled="!name.trim() || !!store.busy || loading">
            保存名称
          </button>
        </div>
      </form></Modal
    >
  </section>
</template>
<style scoped>
.homework-crumb {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 12px 24px;
  border-bottom: 1px solid var(--border);
}
.homework-crumb button {
  border: 0;
  background: none;
  padding: 3px;
}
.homework-list {
  padding: 10px 24px;
  overflow: auto;
  flex: 1;
  position: relative;
}
.homework-row[aria-selected='true'] {
  background: var(--selection);
}
.homework-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.homework-list.drop-active {
  outline: 2px dashed var(--accent);
  outline-offset: -8px;
  background: var(--selection);
}
.homework-drop-hint {
  position: sticky;
  bottom: 10px;
  padding: 10px;
  text-align: center;
  background: var(--bg);
  border: 1px solid var(--accent);
  border-radius: 8px;
  pointer-events: none;
}
.homework-row {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) 145px 65px 70px 65px;
  align-items: center;
  gap: 10px;
  min-height: 42px;
  border-bottom: 1px solid var(--border);
  width: 100%;
  font-size: 13px;
}
.homework-entry {
  flex: 1;
  display: flex;
  gap: 12px;
  align-items: center;
  text-align: left;
  border: 0;
  background: none;
  box-shadow: none;
  min-width: 0;
}
.homework-entry strong {
  font-weight: 450;
  word-break: break-word;
}
.homework-entry svg {
  flex: none;
  color: var(--accent);
}
.homework-location {
  display: flex;
  justify-content: space-between;
  gap: 20px;
  border-top: 1px solid var(--border);
  padding: 10px 24px;
  margin: 0;
}
.homework-columns {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) 145px 65px 70px 65px;
  gap: 10px;
  padding: 8px 0;
  color: var(--muted);
  border-bottom: 1px solid var(--border);
  font-size: 11px;
  position: sticky;
  top: -10px;
  background: var(--bg);
  z-index: 1;
}
.homework-actions {
  display: flex;
}
.homework-crumb .search-field {
  flex: 0 1 210px;
}
.homework-workspace .filter-bar > select {
  max-width: 230px;
  width: 230px;
}
.homework-location .path-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 1100px) {
  .homework-workspace .filter-bar {
    flex-wrap: wrap;
  }
  .homework-row,
  .homework-columns {
    grid-template-columns: minmax(160px, 1fr) 125px 50px 60px 60px;
    gap: 6px;
  }
}
</style>
