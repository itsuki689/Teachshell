<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, toRaw, watch } from 'vue';
import {
  ChevronRight,
  Folder,
  ListChecks,
  MoreHorizontal,
  PanelRight,
  Search,
  X,
} from 'lucide-vue-next';
import type { Course, MaterialFolder } from '../../shared/model';
import { readPlan } from '../../shared/plans';
import { useLibrary } from '../stores/library';
import { useMaterialBrowser } from '../composables/useMaterialBrowser';
import { useMaterialSelection } from '../composables/useMaterialSelection';
import { useMaterialFileActions } from '../composables/useMaterialFileActions';
import { useMaterialKeyboard } from '../composables/useMaterialKeyboard';
import LibraryToolbar from '../components/library/LibraryToolbar.vue';
import MaterialGrid from '../components/library/MaterialGrid.vue';
import MaterialTable from '../components/library/MaterialTable.vue';
import MaterialMoveDialog from '../components/library/MaterialMoveDialog.vue';
import AppSymbol from '../components/AppSymbol.vue';
import CoursePlansDialog from '../components/CoursePlansDialog.vue';
import FolderActions from '../components/FolderActions.vue';
import FolderEditor from '../components/FolderEditor.vue';
import MaterialInspector from '../components/MaterialInspector.vue';
import PreviewDialog from '../components/PreviewDialog.vue';
import MaterialActions from '../components/MaterialActions.vue';
import PluginSelectionActions from '../components/PluginSelectionActions.vue';

const emit = defineEmits<{ import: []; editCourse: [course?: Course]; website: [] }>();
const api = window.teachshelf,
  store = useLibrary();
const canvas = ref<HTMLElement>();
const browser = useMaterialBrowser();
const selection = useMaterialSelection(browser, canvas);
const files = useMaterialFileActions(browser, selection);
useMaterialKeyboard(canvas, browser, selection, files);
const {
  materialCount,
  isScoped,
  currentFolder,
  breadcrumbs,
  expandedFolders,
  openFolder,
  toggleExpanded,
  browserRows,
  hasFilters,
  layout,
  query,
  category,
  format,
} = browser;
const { editingMaterials, inspectorVisible, selectedMaterial, setInspector } = selection;
const {
  contextMenu,
  materialAction,
  quickLook,
  showPreview,
  drop,
  dropActive,
  leaveDrop,
  moving,
  preview,
} = files;
const folderEditor = ref<MaterialFolder | null | undefined>();
const windowFocused = ref(document.hasFocus());
const updateWindowFocus = () => {
  windowFocused.value = document.hasFocus();
};
onMounted(() => {
  window.addEventListener('focus', updateWindowFocus);
  window.addEventListener('blur', updateWindowFocus);
});
onUnmounted(() => {
  window.removeEventListener('focus', updateWindowFocus);
  window.removeEventListener('blur', updateWindowFocus);
});
const showingCoursePlans = ref(false);
const pendingPlans = computed(() =>
  store.state.tasks.filter((task) => {
    const plan = readPlan(toRaw(task));
    return (
      plan.courseID === store.courseID &&
      plan.completionRequired &&
      plan.completedAt == null &&
      plan.archivedAt == null &&
      plan.cancelledAt == null
    );
  }),
);
async function showCoursePlans() {
  if (await store.requestLeave()) showingCoursePlans.value = true;
}
watch(
  () => store.workspaceID,
  () => {
    showingCoursePlans.value = false;
  },
);
const nameColumnWidth = ref<number>();
function presentImport(event: MouseEvent) {
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    (event.currentTarget as HTMLElement)
      .querySelector('svg')
      ?.animate(
        [
          { transform: 'translateY(0)' },
          { transform: 'translateY(-3px)', offset: 0.3 },
          { transform: 'translateY(3px)', offset: 0.65 },
          { transform: 'translateY(0)' },
        ],
        { duration: 420, easing: 'ease-out' },
      );
  emit('import');
}
const folderContext = ref<{ x: number; y: number; folder: MaterialFolder; trigger: HTMLElement }>();
function openFolderMenu(event: MouseEvent, folder: MaterialFolder) {
  folderContext.value = {
    x: event.clientX,
    y: event.clientY,
    folder,
    trigger: event.currentTarget as HTMLElement,
  };
}
async function dissolveFolder(folder: MaterialFolder) {
  if (
    !(await store.requestLeave()) ||
    !(await store.confirm(
      '解散文件夹？',
      '文件夹及子文件夹分组会解除，资料会移回上一级，实际文件保留。',
      '解散文件夹',
    ))
  )
    return;
  await store.change(() => api.dissolveFolder(folder.id), '文件夹已解散');
}
</script>

<template>
  <section
    class="workspace library-workspace"
    :class="{
      'drop-active': dropActive,
      'window-inactive': !windowFocused,
      'materials-editing': editingMaterials,
    }"
    @dragover.prevent="dropActive = true"
    @dragleave="leaveDrop"
    @drop="drop($event)"
  >
    <header class="workspace-header library-heading">
      <div class="heading-block">
        <div class="heading-line">
          <h1>{{ store.title }}</h1>
          <button
            v-if="store.course"
            class="icon-button course-options"
            aria-label="编辑当前课程"
            title="编辑当前课程"
            @click="emit('editCourse', store.course)"
          >
            <MoreHorizontal :size="18" />
          </button>
          <span class="subtle-count">{{ materialCount }} 份</span>
        </div>
        <p>
          {{
            store.course
              ? [
                  store.course.semester,
                  store.course.teacher,
                  store.course.isArchived ? '已归档' : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : '课件、教材与灵感，井然有序。'
          }}
        </p>
      </div>
    </header>
    <LibraryToolbar
      :browser="browser"
      :selection="selection"
      :files="files"
      @import="presentImport"
      @website="emit('website')"
      @new-folder="folderEditor = null"
    />
    <div v-if="isScoped && currentFolder" class="breadcrumb-bar">
      <button
        class="text-button"
        @click="openFolder()"
        @dragover.prevent
        @drop="drop($event, null)"
      >
        <Folder :size="15" />资料
      </button>
      <template v-for="f in breadcrumbs" :key="f.id">
        <ChevronRight :size="13" /><button
          class="text-button"
          @click="openFolder(f)"
          @dragover.prevent
          @drop="drop($event, f.id)"
        >
          {{ f.name }}
        </button>
      </template>
      <span class="spacer" /><button class="text-button" @click="folderEditor = currentFolder">
        编辑文件夹
      </button>
    </div>
    <div v-if="store.course && pendingPlans.length" class="course-pending-bar">
      <ListChecks :size="16" /><strong>{{ pendingPlans.length }} 个待完成计划</strong>
      <span>{{
        pendingPlans
          .slice(0, 2)
          .map((task) => task.title)
          .join(' · ')
      }}</span>
      <button class="text-button" @click="showCoursePlans">查看计划</button>
    </div>
    <CoursePlansDialog
      v-if="showingCoursePlans && store.courseID"
      :course-id="store.courseID"
      @close="showingCoursePlans = false"
    />
    <FolderActions
      v-if="folderContext"
      v-bind="folderContext"
      :expanded="expandedFolders.has(folderContext.folder.id)"
      @close="folderContext = undefined"
      @open="openFolder"
      @toggle="toggleExpanded"
      @edit="folderEditor = $event"
      @dissolve="dissolveFolder"
      @reveal="store.read(() => api.revealFolder($event.id), '已显示文件夹位置')"
    />
    <PluginSelectionActions target="materials" :ids="store.selected" v-slot="{ available, open }">
      <MaterialActions
        v-if="contextMenu"
        v-bind="contextMenu"
        :count="store.selected.length"
        :has-plugin-actions="available"
        @plugins="
          contextMenu = undefined;
          open();
        "
        @close="contextMenu = undefined"
        @action="materialAction"
      />
    </PluginSelectionActions>
    <div class="library-body">
      <div ref="canvas" class="material-canvas">
        <div v-if="!browserRows.length" class="empty-state">
          <Search v-if="hasFilters" :size="43" /><Folder v-else :size="43" />
          <h2>
            {{
              hasFilters
                ? '没有匹配的资料'
                : currentFolder
                  ? '文件夹里还没有资料'
                  : '这里还没有资料'
            }}
          </h2>
          <p>
            {{
              hasFilters ? '尝试其他关键词，或清除类别与格式筛选。' : '导入资料，或将文件拖到这里。'
            }}
          </p>
          <button
            v-if="hasFilters"
            @click="
              query = '';
              category = '';
              format = '';
            "
          >
            清除筛选</button
          ><button v-else class="primary" @click="presentImport">
            <AppSymbol name="import" :size="15" />导入资料
          </button>
        </div>
        <MaterialTable
          v-else-if="layout === 'list'"
          :browser="browser"
          :selection="selection"
          :files="files"
          v-model:name-column-width="nameColumnWidth"
          @folder-menu="openFolderMenu"
          @edit-folder="folderEditor = $event"
        />
        <MaterialGrid
          v-else
          :browser="browser"
          :selection="selection"
          :files="files"
          @folder-menu="openFolderMenu"
        />
      </div>
      <Transition name="material-inspector">
        <div v-if="inspectorVisible" class="material-inspector-drawer">
          <MaterialInspector
            v-if="selectedMaterial"
            :key="selectedMaterial.id"
            :material="selectedMaterial"
            @close="setInspector(false)"
            @preview="showPreview"
            @quick-look="quickLook"
          />
          <aside v-else class="inspector inspector-placeholder">
            <button class="icon-button" aria-label="关闭资料信息" @click="setInspector(false)">
              <X :size="17" />
            </button>
            <PanelRight :size="30" />
            <h3>资料信息</h3>
            <p>
              {{
                store.selected.length
                  ? '已选择多份资料，请选择一份查看详细信息。'
                  : '选择一份资料，查看和编辑名称、类别、标签与备注。'
              }}
            </p>
          </aside>
        </div>
      </Transition>
    </div>
    <div v-if="dropActive" class="drop-label">
      <AppSymbol name="import" :size="25" />松开以导入或移动资料
    </div>
    <FolderEditor
      v-if="folderEditor !== undefined"
      :folder="folderEditor ?? undefined"
      @close="folderEditor = undefined"
    /><PreviewDialog v-if="preview" :id="preview.id" :preview="preview" @close="preview = null" />
    <MaterialMoveDialog v-if="moving" @close="moving = false" />
  </section>
</template>

<style scoped>
.library-heading {
  padding: 22px 24px 14px;
}
.library-heading .heading-line {
  gap: 10px;
}
.library-heading h1 {
  font-size: 26px;
  /* Keep the native scrollport boundary on a whole CSS pixel at 1× scale. */
  line-height: 33px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.library-heading .course-options {
  min-width: 22px;
  min-height: 22px;
  width: 22px;
  height: 22px;
  padding: 1px;
  border: 1.5px solid currentColor;
  border-radius: 50%;
  color: var(--accent);
  background: transparent;
  flex-shrink: 0;
}
.library-heading .heading-block > p {
  font-size: 12px;
  line-height: 18px;
  margin-top: 5px;
}
.library-workspace .breadcrumb-bar {
  height: auto;
  min-height: 34px;
  flex-wrap: wrap;
  padding-block: 3px;
  background: var(--surface);
}
.library-workspace .material-canvas {
  container-type: inline-size;
}
.course-pending-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 24px;
  font-size: 11px;
  background: color-mix(in srgb, var(--accent) 6%, var(--bg));
  flex-shrink: 0;
}
.course-pending-bar strong {
  white-space: nowrap;
  font-weight: 500;
}
.course-pending-bar > span {
  min-width: 0;
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--muted);
}
.course-pending-bar .text-button {
  color: var(--accent);
  font-size: 11px;
  flex-shrink: 0;
}
.material-inspector-drawer {
  position: absolute;
  inset: 0 0 0 auto;
  width: min(320px, 44%);
  z-index: 2;
}
.material-inspector-drawer :deep(.inspector) {
  width: 100%;
}
.material-inspector-enter-active,
.material-inspector-leave-active {
  transition: transform 240ms ease-out;
}
.material-inspector-enter-from,
.material-inspector-leave-to {
  transform: translateX(100%);
}
.library-body {
  overflow: hidden;
}
.inspector-placeholder {
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 24px;
  color: var(--muted);
  text-align: center;
}
.inspector-placeholder > button {
  position: absolute;
  top: 10px;
  right: 10px;
}
.inspector-placeholder p {
  font-size: 13px;
  line-height: 1.6;
}
@media (prefers-reduced-motion: reduce) {
  .material-inspector-enter-active,
  .material-inspector-leave-active {
    transition: none;
  }
}
</style>
