<script setup lang="ts">
import { ref, watch, computed, onUnmounted, shallowRef } from 'vue';
import {
  Folder,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Link,
  ArrowLeft,
  Search,
  Copy,
} from 'lucide-vue-next';
import type { HomeworkEntry, HomeworkListing } from '../../shared/api';
import AppSymbol from '../components/AppSymbol.vue';
import HomeworkActions from '../components/HomeworkActions.vue';
import HomeworkEntryRow from '../components/homework/HomeworkEntryRow.vue';
import HomeworkNameDialog from '../components/homework/HomeworkNameDialog.vue';
import { useHomeworkFiles, type HomeworkLocation } from '../composables/useHomeworkFiles';
import { useHomeworkSelection } from '../composables/useHomeworkSelection';
import { useLibrary } from '../stores/library';

const api = window.teachshelf,
  store = useLibrary(),
  course = ref(store.homeworkCourse ?? ''),
  relative = ref(''),
  listing = ref<HomeworkListing>(),
  loading = ref(false),
  query = ref('');
const editing = shallowRef<{ item?: HomeworkEntry; target: HomeworkLocation }>();
const entries = computed(() =>
  (listing.value?.entries ?? []).filter((entry) =>
    entry.name.toLocaleLowerCase().includes(query.value.toLocaleLowerCase()),
  ),
);
const mountedWorkspace = store.workspaceID;
let sequence = 0,
  active = true;
const location = (): HomeworkLocation => ({
  workspace: store.workspaceID,
  course: course.value,
  relative: relative.value,
});
const sameLocation = (value: HomeworkLocation) =>
  active &&
  value.workspace === store.workspaceID &&
  value.course === course.value &&
  value.relative === relative.value;
const crumbs = computed(() => relative.value.split('/').filter(Boolean));
const folderPath = computed(() => {
  const base = listing.value?.root;
  if (!base || !relative.value) return base;
  const separator = base.includes('\\') ? '\\' : '/';
  return base.replace(/[\\/]+$/, '') + separator + relative.value.split('/').join(separator);
});

const selection = useHomeworkSelection(entries, {
  blocked: () => loading.value || !!store.busy,
  editing: () => !!editing.value,
  goUp: () => (relative.value ? go(crumbs.value.slice(0, -1).join('/')) : undefined),
  openItems: () => openItems(),
});
const {
  grid,
  selectedSet,
  selected,
  chosen,
  contextMenu,
  clearSelection,
  retainSelection,
  key,
  select,
  showContext,
  selectPath,
} = selection;
const { openItems, copyPaths, act, importFiles, dropActive, dragOver, leaveDrop, drop, reveal } =
  useHomeworkFiles(selection, {
    location,
    sameLocation,
    go,
    load,
    ready: () => !loading.value && !!listing.value,
  });
watch(query, retainSelection);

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
      retainSelection();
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
    editing.value = undefined;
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
async function go(value: string) {
  editing.value = undefined;
  clearSelection();
  query.value = '';
  relative.value = value;
  await load();
}

function edit(item?: HomeworkEntry) {
  if (loading.value || !listing.value) return;
  editing.value = { item, target: location() };
}
async function save(name: string) {
  const editor = editing.value;
  if (!editor || !sameLocation(editor.target) || loading.value) return;
  const { item, target } = editor;
  const result = await store.run(() =>
    item
      ? api.renameHomework(target.course || undefined, item.relativePath, name)
      : api.createHomeworkFolder(target.course || undefined, target.relative, name),
  );

  if (result && sameLocation(target) && editing.value === editor) {
    editing.value = undefined;
    await load();
    if (item && sameLocation(target)) selectPath(result.relativePath);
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
    <header class="workspace-header shortcut-header">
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
      ><button v-if="listing" @click="reveal(relative)"><FolderOpen :size="15" />文件位置</button>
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

      <HomeworkEntryRow
        v-for="entry in entries"
        :key="entry.relativePath"
        :entry="entry"
        :selected="selectedSet.has(entry.relativePath)"
        @select="select"
        @context="showContext"
        @edit="edit"
        @open="openItems"
        @reveal="reveal($event.relativePath)"
      />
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
    <HomeworkNameDialog
      v-if="editing"
      :entry="editing.item"
      :busy="!!store.busy || loading"
      @save="save"
      @close="editing = undefined"
    />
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
.homework-location {
  display: flex;
  justify-content: space-between;
  gap: 20px;
  border-top: 1px solid var(--border);
  padding: 10px 24px;
  margin: 0;
}
.homework-row,
.homework-columns {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) 145px 65px 70px 65px;
  gap: 10px;
}
.homework-columns {
  padding: 8px 0;
  color: var(--muted);
  border-bottom: 1px solid var(--border);
  font-size: 11px;
  position: sticky;
  top: -10px;
  background: var(--bg);
  z-index: 1;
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
