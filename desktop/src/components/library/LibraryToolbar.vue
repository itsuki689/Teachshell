<script setup lang="ts">
import type { MaterialBrowser } from '../../composables/useMaterialBrowser';
import type { MaterialSelection } from '../../composables/useMaterialSelection';
import type { MaterialFileActions } from '../../composables/useMaterialFileActions';
import { useLibrary } from '../../stores/library';
import {
  File,
  Tag,
  ArrowUpDown,
  Search,
  X,
  Globe,
  FolderPlus,
  Grid2X2,
  List,
  PanelRight,
  Check,
  Pencil,
  Copy,
  Download,
  Trash2,
  MoveRight,
} from 'lucide-vue-next';
import AppSymbol from '../AppSymbol.vue';
const props = defineProps<{
  browser: MaterialBrowser;
  selection: MaterialSelection;
  files: MaterialFileActions;
}>();
const store = useLibrary();
const emit = defineEmits<{ website: []; import: [event: MouseEvent]; newFolder: [] }>();
const { query, category, format, sort, formats, categories, openFolder, isScoped, layout } =
  props.browser;
const {
  editingMaterials,
  inspectorVisible,
  setInspector,
  showInspector,
  selectAll,
  clearSelected,
  toggleEditing,
} = props.selection;
const { copyFiles, exportZip, exportCopies, beginMove, copyingFiles, drop, remove } = props.files;
</script>

<template>
  <div class="library-command-bar">
    <button
      class="text-button library-section-title"
      @click="openFolder()"
      @dragover.prevent
      @drop="drop($event, null)"
    >
      {{ store.course ? '课程资料' : '资料' }}
    </button>
    <div
      class="library-filter-controls"
      :class="{ 'controls-hidden': editingMaterials }"
      :inert="editingMaterials"
      :aria-hidden="editingMaterials"
    >
      <div class="filter-bar">
        <label class="search-field">
          <Search :size="16" /><input
            v-model="query"
            aria-label="搜索资料"
            placeholder="搜索资料"
            title="搜索名称、课程、标签和备注"
          /><button v-if="query" class="icon-button" aria-label="清除搜索" @click="query = ''">
            <X :size="13" />
          </button>
        </label>
        <label class="icon-select" :class="{ filtered: !!format }"
          ><File :size="18" aria-hidden="true" /><select
            v-choice
            v-model="format"
            aria-label="格式筛选"
          >
            <option value="">全部格式</option>
            <option v-for="f in formats" :key="f">{{ f }}</option>
          </select></label
        >
        <label class="icon-select" :class="{ filtered: !!category }"
          ><Tag :size="18" aria-hidden="true" /><select
            v-choice
            v-model="category"
            aria-label="类别筛选"
          >
            <option value="">全部类别</option>
            <option v-for="c in categories" :key="c">{{ c }}</option>
          </select></label
        >
        <label class="icon-select" :class="{ filtered: sort !== 'time' }"
          ><ArrowUpDown :size="18" aria-hidden="true" /><select
            v-choice
            v-model="sort"
            aria-label="排序"
          >
            <option value="time">最近添加</option>
            <option value="name">名称</option>
            <option value="recent">最近打开</option>
            <option value="size">文件大小</option>
            <option value="custom">自定义顺序</option>
          </select></label
        >
      </div>
      <div class="toolbar-controls">
        <button
          v-if="store.course"
          class="icon-button"
          aria-label="教学网站"
          title="教学网站"
          @click="emit('website')"
        >
          <Globe :size="18" />
        </button>
        <button
          v-if="isScoped"
          class="icon-button"
          aria-label="新建文件夹"
          title="新建文件夹"
          @click="emit('newFolder')"
        >
          <FolderPlus :size="18" />
        </button>
        <button
          class="icon-button"
          aria-label="导入资料"
          title="导入资料"
          @click="emit('import', $event)"
        >
          <AppSymbol name="import" :size="18" />
        </button>
        <div class="segmented library-view-switch" role="group" aria-label="资料视图">
          <button
            :class="{ active: layout === 'list' }"
            :aria-pressed="layout === 'list'"
            aria-label="列表视图"
            title="列表视图"
            @click="layout = 'list'"
          >
            <List :size="18" />
          </button>
          <button
            :class="{ active: layout === 'grid' }"
            :aria-pressed="layout === 'grid'"
            aria-label="封面视图"
            title="封面视图"
            @click="layout = 'grid'"
          >
            <Grid2X2 :size="18" />
          </button>
        </div>
        <button
          class="icon-button"
          :class="{ active: inspectorVisible }"
          :aria-pressed="inspectorVisible"
          aria-label="资料信息"
          title="资料信息"
          @click="setInspector(!showInspector)"
        >
          <PanelRight :size="18" />
        </button>
      </div>
    </div>
    <div
      class="selection-bar"
      :class="{ 'controls-hidden': !editingMaterials }"
      :inert="!editingMaterials"
      :aria-hidden="!editingMaterials"
    >
      <span>已选择 {{ store.selected.length }} 份</span
      ><button class="text-button" @click="selectAll(true)">全选</button
      ><button @click="beginMove"><MoveRight :size="14" />移动到…</button
      ><button :disabled="copyingFiles || !!store.busy" @click="copyFiles">
        <Copy :size="14" />复制文件</button
      ><button :disabled="!!store.busy" @click="exportZip">
        <Download :size="14" />导出为 ZIP…</button
      ><button :disabled="!!store.busy" @click="exportCopies">
        <Download :size="14" />导出副本…</button
      ><button @click="remove"><Trash2 :size="14" />移除记录</button><span class="spacer" /><button
        class="text-button"
        @click="clearSelected"
      >
        取消选择
      </button>
    </div>
    <button
      class="icon-button edit-materials"
      :class="{ active: editingMaterials }"
      :aria-label="editingMaterials ? '完成资料编辑' : '编辑资料'"
      :title="editingMaterials ? '完成资料编辑' : '编辑资料'"
      @click="toggleEditing"
    >
      <Check v-if="editingMaterials" :size="18" /><Pencil v-else :size="18" />
    </button>
  </div>
</template>

<style scoped>
.library-command-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  column-gap: 12px;
  row-gap: 10px;
  padding: 0 24px 14px;
  min-height: 50px;
  flex-shrink: 0;
}
.library-section-title {
  margin-right: auto;
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.library-command-bar .filter-bar {
  padding: 0;
  gap: 8px;
  min-width: 0;
}
.library-command-bar .search-field {
  flex: 0 1 164px;
  width: 164px;
  min-width: 100px;
  height: 32px;
  border-color: var(--border);
  background: var(--bg);
}
.library-command-bar .filter-bar > select {
  width: 92px;
  max-width: 112px;
  min-height: 32px;
  padding-left: 9px;
  padding-right: 23px;
  background-color: var(--bg);
}
.library-command-bar .toolbar-controls {
  gap: 8px;
}
.library-command-bar .toolbar-controls > .icon-button,
.library-view-switch button {
  min-width: 34px;
  min-height: 32px;
  width: 34px;
  height: 32px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
}
.library-view-switch {
  gap: 5px;
  padding: 0 0 0 8px;
  border: 0;
  border-left: 1px solid var(--border);
  border-radius: 0;
  background: transparent;
}
.library-view-switch button.active {
  background: var(--accent) !important;
  border-color: var(--accent);
  color: white;
  box-shadow: none;
}
@media (max-width: 1200px) {
  .library-command-bar {
    gap: 9px;
  }
  .library-section-title {
    width: 100%;
  }
  .library-command-bar .filter-bar {
    flex: 1;
  }
  .library-command-bar .search-field {
    flex: 1;
  }
  .library-command-bar .toolbar-controls {
    gap: 5px;
  }
}

.selection-bar {
  flex-wrap: wrap;
}
.library-command-bar {
  display: grid;
  grid-template-columns: minmax(64px, 1fr) minmax(0, auto) 34px;
  flex-wrap: nowrap;
  position: relative;
  min-height: 50px;
}
.library-section-title {
  grid-column: 1;
  grid-row: 1;
  width: auto;
}
.library-filter-controls,
.library-command-bar .selection-bar {
  grid-column: 2 / 3;
  grid-row: 1 / 2;
  display: flex;
  align-items: center;
  gap: 8px;
  opacity: 1;
  transition: opacity 180ms ease-in-out;
}
.library-command-bar .controls-hidden {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition:
    opacity 180ms ease-in-out,
    visibility 0s linear 180ms;
}
.library-command-bar .selection-bar {
  position: absolute;
  inset: 0;
  padding: 0;
  min-height: 32px;
  border: 0;
  background: none;
  flex-wrap: nowrap;
  max-width: 100%;
  min-width: 0;
  overflow-x: auto;
  font-size: 11px;
}
.library-command-bar .selection-bar > span {
  white-space: nowrap;
}
.library-command-bar .selection-bar button {
  flex-shrink: 0;
}
.edit-materials {
  grid-column: 3;
  grid-row: 1;
  width: 34px;
  height: 32px;
  border: 1px solid var(--border);
  border-radius: 8px;
}
.library-command-bar .search-field {
  width: clamp(100px, 12vw, 164px);
  flex-basis: auto;
}
.icon-select {
  position: relative;
  display: flex;
  width: 48px;
  height: 32px;
  align-items: center;
  color: var(--text);
}
.icon-select > svg {
  position: absolute;
  left: 10px;
  pointer-events: none;
  z-index: 1;
}
.icon-select select {
  width: 100%;
  height: 32px;
  color: transparent;
  padding: 0;
  background-color: var(--bg);
}
.icon-select.filtered {
  color: var(--accent);
}
.icon-select.filtered select {
  border-color: var(--accent);
}
@media (max-width: 1200px) {
  .library-command-bar {
    column-gap: 6px;
  }
  .library-command-bar .library-section-title {
    width: auto;
  }
  .library-command-bar .search-field {
    width: 110px;
  }
  .library-filter-controls {
    gap: 5px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .library-filter-controls,
  .selection-bar {
    transition: none;
  }
}
</style>
