<script setup lang="ts">
import type { MaterialBrowser } from '../../composables/useMaterialBrowser';
import type { MaterialSelection } from '../../composables/useMaterialSelection';
import type { MaterialFileActions } from '../../composables/useMaterialFileActions';
import { useLibrary } from '../../stores/library';
import type { MaterialFolder } from '../../../shared/model';
import { computed, onUnmounted, ref, watch } from 'vue';
import { ChevronRight, Folder, MoreHorizontal, Star } from 'lucide-vue-next';
import { dateMs } from '../../../shared/model';
import { extension } from '../../composables/useMaterialBrowser';
const props = defineProps<{
  browser: MaterialBrowser;
  selection: MaterialSelection;
  files: MaterialFileActions;
}>();
const store = useLibrary(),
  api = window.teachshelf;
const emit = defineEmits<{
  folderMenu: [event: MouseEvent, folder: MaterialFolder];
  editFolder: [folder: MaterialFolder];
}>();
const nameColumnWidth = defineModel<number>('nameColumnWidth');
const surface = ref<HTMLElement>();
const { browserRows, openFolder, toggleExpanded, canReorder } = props.browser;
const {
  editingMaterials,
  folderMaterials,
  folderSelected,
  folderPartial,
  toggleFolder,
  prepareDrag,
  drag,
  select,
  toggle,
  selectAll,
  allMaterialsSelected,
  someMaterialsSelected,
} = props.selection;
const { showContext, drop, reorderTargetID } = props.files;
function size(n: number) {
  return n < 1024
    ? n + ' B'
    : n < 1024 * 1024
      ? (n / 1024).toFixed(1) + ' KB'
      : (n / 1048576).toFixed(1) + ' MB';
}
function date(value: number | string) {
  return new Date(dateMs(value)).toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}
// Capture departing rows together, before any one of them leaves table flow.
// Keeping their column widths lets the remaining rows animate into place without
// the browser redistributing cells in the detached table rows.
const leavingRows = new WeakMap<
  Element,
  { top: number; left: number; width: number; cells: number[] }
>();
watch(browserRows, (rows, previous) => {
  const remaining = new Set(rows.map((row) => row.id));
  const removed = new Set(previous.filter((row) => !remaining.has(row.id)).map((row) => row.id));
  const table = surface.value;
  if (!removed.size || !table) return;
  const origin = table.getBoundingClientRect();
  table.querySelectorAll<HTMLTableRowElement>('tr[data-browser-id]').forEach((row) => {
    if (!removed.has(row.dataset.browserId!)) return;
    const rect = row.getBoundingClientRect();
    leavingRows.set(row, {
      top: rect.top - origin.top,
      left: rect.left - origin.left,
      width: rect.width,
      cells: Array.from(row.cells, (cell) => cell.getBoundingClientRect().width),
    });
  });
});
function prepareRowLeave(element: Element) {
  const row = element as HTMLTableRowElement;
  const geometry = leavingRows.get(row);
  if (!geometry) return;
  row.style.top = `${geometry.top}px`;
  row.style.left = `${geometry.left}px`;
  row.style.width = `${geometry.width}px`;
  Array.from(row.cells).forEach((cell, index) => {
    cell.style.width = `${geometry.cells[index]}px`;
  });
  row.inert = true;
}
function clearRowLeave(element: Element) {
  const row = element as HTMLTableRowElement;
  for (const property of ['top', 'left', 'width']) row.style.removeProperty(property);
  Array.from(row.cells).forEach((cell) => cell.style.removeProperty('width'));
  row.inert = false;
  leavingRows.delete(row);
}
const folderGuides = computed(() =>
  browserRows.value.flatMap((row, index, rows) => {
    if (
      !row.folder ||
      !row.expanded ||
      !rows[index + 1]?.ancestors.some((ancestor) => ancestor.id === row.id)
    )
      return [];
    let end = index + 1;
    while (rows[end + 1]?.ancestors.some((ancestor) => ancestor.id === row.id)) end++;
    return [
      {
        id: row.id,
        left: 36 + row.ancestors.length * 22,
        top: 29 + (index + 1) * 62 + 4,
        height: (end - index) * 62 - 8,
        color: row.folder.colorHex || store.course?.colorHex || 'var(--accent)',
      },
    ];
  }),
);
let stopColumnResize: (() => void) | undefined;
function resizeNameColumn(event: PointerEvent) {
  if (event.button !== 0) return;
  const header = (event.currentTarget as HTMLElement).parentElement!;
  const start = header.getBoundingClientRect().width;
  const origin = event.clientX;
  const move = (e: PointerEvent) => {
    nameColumnWidth.value = Math.max(200, start + e.clientX - origin);
  };
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', stop);
    stopColumnResize = undefined;
  };
  stopColumnResize?.();
  stopColumnResize = stop;
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', stop, { once: true });
}
onUnmounted(() => stopColumnResize?.());
</script>

<template>
  <div ref="surface" class="material-table-surface">
    <table
      class="materials-table"
      :style="
        nameColumnWidth ? { width: nameColumnWidth + 336 + 'px', minWidth: '100%' } : undefined
      "
      aria-label="资料列表"
    >
      <thead>
        <tr>
          <th class="check-cell">
            <input
              v-if="editingMaterials"
              class="selection-checkbox"
              type="checkbox"
              aria-label="选择全部资料"
              :checked="allMaterialsSelected"
              :indeterminate="someMaterialsSelected"
              @change="selectAll(false, $event)"
            />
          </th>
          <th
            class="name-column"
            :style="{ width: nameColumnWidth ? nameColumnWidth + 'px' : undefined }"
          >
            名称<button
              class="column-resizer"
              aria-label="调整名称列宽"
              title="拖动调整名称列宽"
              @pointerdown.prevent="resizeNameColumn"
              @keydown.left.prevent="nameColumnWidth = Math.max(200, (nameColumnWidth || 314) - 20)"
              @keydown.right.prevent="nameColumnWidth = (nameColumnWidth || 314) + 20"
            />
          </th>
          <th>类别</th>
          <th>大小</th>
          <th>添加日期</th>
          <th class="star-cell">收藏</th>
        </tr>
      </thead>
      <TransitionGroup
        name="material-row"
        tag="tbody"
        @before-leave="prepareRowLeave"
        @after-leave="clearRowLeave"
        @leave-cancelled="clearRowLeave"
      >
        <template v-for="row in browserRows" :key="row.id">
          <tr
            v-if="row.folder"
            :key="row.id"
            class="folder-row"
            :class="{ expanded: row.expanded, selected: folderSelected(row.id) }"
            :data-browser-id="row.id"
            :data-folder-id="row.id"
            :aria-expanded="row.expanded"
            :style="{ '--row-depth': row.ancestors.length }"
            tabindex="0"
            @click="toggleExpanded(row.folder)"
            @dblclick="openFolder(row.folder)"
            @dragover.prevent
            @drop="drop($event, row.id)"
            @contextmenu.prevent="emit('folderMenu', $event, row.folder)"
          >
            <td class="check-cell">
              <span class="row-surface" aria-hidden="true" />
              <input
                v-if="editingMaterials"
                class="selection-checkbox"
                type="checkbox"
                :aria-label="'选择文件夹内资料 ' + row.folder.name"
                :checked="folderSelected(row.id)"
                :indeterminate="folderPartial(row.id)"
                :disabled="!folderMaterials(row.id).length"
                @click.stop
                @dblclick.stop
                @change="toggleFolder(row.id, $event)"
              />
            </td>
            <td class="tree-name-cell">
              <div class="folder-name">
                <button
                  class="folder-disclosure icon-button"
                  :aria-label="(row.expanded ? '收起' : '展开') + '文件夹 ' + row.folder.name"
                  :aria-expanded="row.expanded"
                  @click.stop="toggleExpanded(row.folder)"
                  @dblclick.stop
                >
                  <ChevronRight :size="14" :class="{ rotated: row.expanded }" />
                </button>
                <button
                  class="folder-open"
                  title="单击展开或收起，双击进入文件夹"
                  @click.stop="toggleExpanded(row.folder)"
                  @dblclick.stop="openFolder(row.folder)"
                >
                  <Folder
                    :size="20"
                    :fill="row.expanded ? 'currentColor' : 'none'"
                    :style="{
                      color: row.folder.colorHex || store.course?.colorHex || 'var(--accent)',
                    }"
                  />
                  <span
                    ><strong>{{ row.folder.name }}</strong
                    ><small :class="{ 'folder-missing': row.folder.isMissing }"
                      >{{ row.folder.isMissing ? '文件夹缺失 · ' : ''
                      }}{{ folderMaterials(row.id).length }} 份资料</small
                    ></span
                  >
                </button>
              </div>
            </td>
            <td><span class="material-category">文件夹</span></td>
            <td>{{ folderMaterials(row.id).length }} 份资料</td>
            <td>{{ date(row.folder.createdAt) }}</td>
            <td class="star-cell" @click.stop @dblclick.stop>
              <button
                class="icon-button"
                :aria-label="'编辑文件夹 ' + row.folder.name"
                @click="emit('editFolder', row.folder)"
              >
                <MoreHorizontal :size="16" />
              </button>
            </td>
          </tr>
          <tr
            v-else-if="row.material"
            :key="row.id"
            :class="{
              selected: store.selected.includes(row.id),
              missing: row.material.isMissing,
              'reorder-target': reorderTargetID === row.id,
            }"
            :aria-selected="store.selected.includes(row.id)"
            :data-browser-id="row.id"
            :style="{
              '--row-depth': row.ancestors.length,
              '--file-color':
                store.state.courses.find((c) => c.id === row.material?.courseID)?.colorHex ||
                'var(--accent)',
            }"
            tabindex="0"
            draggable="true"
            @pointerdown="prepareDrag($event, row.material)"
            @click="select($event, row.material)"
            @dblclick="store.run(() => api.openMaterial(row.id), '已打开资料')"
            @keydown.enter.self.prevent="store.run(() => api.openMaterial(row.id), '已打开资料')"
            @contextmenu.prevent="showContext($event, row.material)"
            @dragstart="drag($event, row.material)"
            @dragover.prevent="reorderTargetID = canReorder ? row.id : ''"
            @dragleave="reorderTargetID = ''"
            @drop="drop($event, row.material.folderID, row.id)"
          >
            <td class="check-cell">
              <span class="row-surface" aria-hidden="true" />
              <input
                v-if="editingMaterials"
                class="selection-checkbox"
                type="checkbox"
                :checked="store.selected.includes(row.id)"
                :aria-label="'选择 ' + row.material.title"
                @click.stop
                @dblclick.stop
                @change="toggle(row.id, $event)"
              />
            </td>
            <td class="tree-name-cell">
              <div class="material-name">
                <div class="file-badge" :data-extension="extension(row.material.originalName)">
                  {{ extension(row.material.originalName).slice(0, 5) }}
                </div>
                <span
                  ><strong>{{ row.material.title }}</strong
                  ><small
                    >{{ row.material.isMissing ? '文件缺失 · ' : ''
                    }}{{
                      store.state.courses.find((c) => c.id === row.material?.courseID)?.name ??
                      '未分类'
                    }}{{ row.material.tags ? ' · ' + row.material.tags : '' }}</small
                  ></span
                >
              </div>
            </td>
            <td>
              <span class="material-category">{{ row.material.category }}</span>
            </td>
            <td>{{ size(row.material.size) }}</td>
            <td>{{ date(row.material.addedAt) }}</td>
            <td class="star-cell" @click.stop>
              <button
                class="icon-button"
                :class="{ favorite: row.material.isFavorite }"
                :aria-label="(row.material.isFavorite ? '取消收藏 ' : '收藏 ') + row.material.title"
                @click="
                  store.change(
                    () => api.updateMaterial(row.id, { isFavorite: !row.material!.isFavorite }),
                    '收藏已更新',
                  )
                "
              >
                <Star :size="17" :fill="row.material.isFavorite ? 'currentColor' : 'none'" />
              </button>
            </td>
          </tr>
        </template>
      </TransitionGroup>
    </table>
    <TransitionGroup name="folder-guide" tag="div" class="folder-guide-overlay" aria-hidden="true">
      <span
        v-for="guide in folderGuides"
        :key="guide.id"
        class="folder-guide"
        :style="{
          left: guide.left + 'px',
          top: guide.top + 'px',
          height: guide.height + 'px',
          background: guide.color,
        }"
      />
    </TransitionGroup>
  </div>
</template>

<style scoped src="./material-table.css"></style>
