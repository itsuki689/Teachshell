<script setup lang="ts">
import type { MaterialBrowser } from '../../composables/useMaterialBrowser';
import type { MaterialSelection } from '../../composables/useMaterialSelection';
import type { MaterialFileActions } from '../../composables/useMaterialFileActions';
import { useLibrary } from '../../stores/library';
import type { MaterialFolder } from '../../../shared/model';
import { computed } from 'vue';
import { Check, Folder, Star } from 'lucide-vue-next';
import MaterialThumbnail from '../MaterialThumbnail.vue';
const props = defineProps<{
  browser: MaterialBrowser;
  selection: MaterialSelection;
  files: MaterialFileActions;
}>();
const store = useLibrary(),
  api = window.teachshelf;
const emit = defineEmits<{ folderMenu: [event: MouseEvent, folder: MaterialFolder] }>();
const { coverRows, openFolder, canReorder } = props.browser;
const {
  editingMaterials,
  folderMaterials,
  folderSelected,
  folderPartial,
  toggleFolderFromCard,
  toggleFolder,
  prepareDrag,
  select,
  drag,
} = props.selection;
const { showContext, drop, reorderTargetID } = props.files;
const folders = computed(() => coverRows.value.flatMap((row) => (row.folder ? [row.folder] : [])));
const coverMaterials = computed(() =>
  coverRows.value.flatMap((row) => (row.material ? [row.material] : [])),
);
</script>

<template>
  <div class="material-grid">
    <article
      v-for="f in folders"
      :key="f.id"
      class="material-cover folder-cover"
      :data-browser-id="f.id"
      tabindex="0"
      role="group"
      :aria-label="'文件夹 ' + f.name"
      :class="{ selected: folderSelected(f.id) }"
      :style="{ '--folder-color': f.colorHex || store.course?.colorHex || 'var(--accent)' }"
      @click="editingMaterials ? toggleFolderFromCard(f.id) : openFolder(f)"
      @keydown.enter.self.prevent="openFolder(f)"
      @dragover.prevent
      @drop="drop($event, f.id)"
      @contextmenu.prevent="emit('folderMenu', $event, f)"
    >
      <input
        class="cover-select selection-checkbox"
        v-show="editingMaterials"
        type="checkbox"
        :aria-label="'选择文件夹内资料 ' + f.name"
        :checked="folderSelected(f.id)"
        :indeterminate="folderPartial(f.id)"
        :disabled="!folderMaterials(f.id).length"
        @click.stop
        @change="toggleFolder(f.id, $event)"
      />
      <div class="folder-cover-art">
        <Folder :size="76" fill="currentColor" :stroke-width="1" />
      </div>
      <strong>{{ f.name }}</strong
      ><span>{{ folderMaterials(f.id).length }} 项{{ f.isMissing ? ' · 位置丢失' : '' }}</span>
    </article>
    <button
      v-for="m in coverMaterials"
      :key="m.id"
      class="material-cover"
      :data-browser-id="m.id"
      :aria-selected="store.selected.includes(m.id)"
      :class="{
        selected: store.selected.includes(m.id),
        'reorder-target': reorderTargetID === m.id,
      }"
      draggable="true"
      @pointerdown="prepareDrag($event, m)"
      @click="select($event, m)"
      @dblclick="store.run(() => api.openMaterial(m.id), '已打开资料')"
      @contextmenu.prevent="showContext($event, m)"
      @dragstart="drag($event, m)"
      @dragover.prevent="reorderTargetID = canReorder ? m.id : ''"
      @dragleave="reorderTargetID = ''"
      @drop="drop($event, m.folderID, m.id)"
    >
      <span
        class="cover-selection-mark"
        :class="{
          checked: store.selected.includes(m.id),
          editing: editingMaterials,
          'selection-checkbox': editingMaterials,
        }"
        aria-hidden="true"
        ><Check v-if="store.selected.includes(m.id) && !editingMaterials" :size="14"
      /></span>
      <MaterialThumbnail :material="m" />
      <strong>{{ m.title }}</strong
      ><span>{{
        m.isMissing
          ? '文件缺失'
          : store.state.courses.find((course) => course.id === m.courseID)?.name || '未分类'
      }}</span
      ><Star v-if="m.isFavorite" class="cover-star" :size="14" fill="currentColor" />
    </button>
  </div>
</template>

<style scoped>
.material-cover {
  min-height: 266px;
  padding: 10px;
  border-radius: 10px;
}
.material-cover strong {
  min-height: 34px;
  font-size: 13px;
  font-weight: 500;
  line-height: 17px;
}
.material-cover .cover-sheet,
.folder-cover-art {
  width: 100%;
  height: 205px;
}
.folder-cover-art {
  width: 100%;
  display: grid;
  place-items: center;
  border-radius: 12px;
  color: var(--folder-color);
  background: color-mix(in srgb, var(--folder-color) 10%, var(--bg));
}
.folder-cover:hover .folder-cover-art svg {
  transform: translateY(-3px);
}
.cover-select,
.cover-selection-mark {
  position: absolute;
  left: 16px;
  top: 16px;
  z-index: 1;
  width: 16px;
  height: 16px;
}
.cover-selection-mark {
  display: grid;
  place-items: center;
  border: 1px solid var(--muted);
  border-radius: 4px;
  background: var(--bg);
  font-size: 11px;
  color: var(--accent);
}
.cover-selection-mark.checked {
  border-color: var(--accent);
  background: var(--selection);
}
@media (prefers-reduced-motion: reduce) {
  .folder-cover:hover .folder-cover-art svg {
    transform: none;
  }
}
.material-grid {
  grid-template-columns: repeat(auto-fill, minmax(155px, 200px));
  gap: 26px 24px;
  justify-content: start;
}
.material-cover {
  align-items: flex-start;
  text-align: left;
  transition:
    background-color 200ms ease-out,
    border-color 180ms ease-out;
}
.material-cover .cover-sheet {
  transition:
    transform 200ms ease-out,
    box-shadow 200ms ease-out;
}
.material-cover:hover .cover-sheet {
  transform: translateY(-3px);
  box-shadow: 0 6px 10px #0000002b;
}
.folder-cover-art svg {
  transition: transform 200ms ease-out;
}
.material-cover:hover {
  background: color-mix(in srgb, var(--accent) 4%, transparent);
  border-color: color-mix(in srgb, var(--accent) 20%, transparent);
}
.material-cover.selected {
  background: var(--selection);
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
}
.cover-selection-mark {
  left: auto;
  right: 16px;
  width: 21px;
  height: 21px;
  border-radius: 50%;
  border: 0;
  color: white;
  background: var(--accent);
  opacity: 0;
  transition: opacity 180ms ease-out;
}
.cover-selection-mark.checked {
  color: white;
  background: var(--accent);
  opacity: 1;
}
.cover-selection-mark.editing {
  left: 16px;
  right: auto;
  width: 16px;
  height: 16px;
  border-radius: 4px;
  opacity: 1;
  border: 1px solid var(--muted);
  background: var(--bg);
  color: var(--accent);
}
@media (prefers-reduced-motion: reduce) {
  .material-cover:hover .cover-sheet,
  .folder-cover:hover .folder-cover-art svg {
    transform: none;
  }
}
.reorder-target {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
</style>
