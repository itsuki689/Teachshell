<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { Archive } from 'lucide-vue-next';
import { storeToRefs } from 'pinia';
import { orderedCourses } from '../../shared/course-order';
import CourseSelectionEffect from './CourseSelectionEffect.vue';
import PluginNavigation from './plugins/PluginNavigation.vue';
import { shortcutSymbols } from './plugins/PluginShortcutOptions.vue';
import AppSymbol from './AppSymbol.vue';
import type { Course } from '../../shared/model';
import { useWorkspaceNavigation } from '../composables/useWorkspaceNavigation';
import { useLibrary } from '../stores/library';
import { useLibraryCatalog } from '../stores/library-catalog';
import { useWorkspaceUI } from '../stores/workspace-ui';
import { usePluginWorkbench } from '../stores/plugin-workbench';
const api = window.teachshelf;
defineOptions({ name: 'AppSidebar' });
defineProps<{ topNavigation?: boolean }>();
const store = useLibrary();
const catalog = useLibraryCatalog();
const libraryDescription = computed(() => {
  const library = catalog.current;
  if (!library) return;
  const status = library.currentSemester ? '当前学期' : library.archived ? '已归档' : '';
  return [catalog.currentKindLabel, status, library.name].filter(Boolean).join(' · ');
});
const emit = defineEmits<{ editCourse: [course?: Course] }>();
const ui = useWorkspaceUI();
const workbench = usePluginWorkbench();
const pluginSettingsActive = computed(
  () => store.route === 'settings' && ui.settingsTab === 'plugins',
);
const { sections } = useWorkspaceNavigation();
async function openPluginSettings() {
  if (!(await store.navigate('settings'))) return;
  ui.pluginDetailID = undefined;
  ui.settingsTab = 'plugins';
}
const { semester } = storeToRefs(ui);
const archive = ref('active');
const hoveredCourse = ref('');
const draggingCourse = ref('');
const insertion = ref<{ id: string; after: boolean }>();
const courseMenu = ref<HTMLDivElement>();
const menuCourse = ref<Course>();
function clearDrag() {
  draggingCourse.value = '';
  insertion.value = undefined;
}
function startCourseDrag(event: DragEvent, course: Course) {
  if (!event.dataTransfer) return;
  draggingCourse.value = course.id;
  event.dataTransfer.setData('application/x-teachshell-course', course.id);
  event.dataTransfer.effectAllowed = 'move';
}
function dragOver(event: DragEvent, course: Course) {
  if (!draggingCourse.value) return;
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
  insertion.value = { id: course.id, after: event.clientY > bounds.top + bounds.height / 2 };
}
async function courseDrop(event: DragEvent, course: Course) {
  const id = event.dataTransfer?.getData('application/x-teachshell-course');
  if (!id) {
    await drop(event, course.id);
    return;
  }
  const target = insertion.value;
  clearDrag();
  if (!target || !store.snapshot) return;
  const visibleIDs = courses.value.map((item) => item.id);
  const beforeID = target.after ? visibleIDs[visibleIDs.indexOf(target.id) + 1] : target.id;
  await store.change(
    () =>
      api.reorderCourse(id, beforeID, visibleIDs, {
        root: store.snapshot!.root,
        revision: store.snapshot!.revision,
      }),
    '课程顺序已保存',
  );
}
async function rowKey(event: KeyboardEvent, course: Course) {
  if (event.target !== event.currentTarget) return;
  const row = event.currentTarget as HTMLElement;
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    event.stopPropagation();
    const index = courses.value.findIndex((item) => item.id === course.id);
    const target =
      courses.value[
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? courses.value.length - 1
            : Math.max(
                0,
                Math.min(courses.value.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)),
              )
      ];
    if (target && (await store.navigate('course:' + target.id))) {
      row.parentElement?.querySelector<HTMLElement>(`[data-course-id="${target.id}"]`)?.focus();
    }
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    void store.navigate('course:' + course.id);
  } else if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
    event.preventDefault();
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    void openCourseMenu(course, box.left + 20, box.bottom);
  }
}
async function openCourseMenu(course: Course, x: number, y: number) {
  menuCourse.value = course;
  await nextTick();
  const menu = courseMenu.value!;
  menu.showPopover();
  const box = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(x, innerWidth - box.width - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, innerHeight - box.height - 8)) + 'px';
  menu.querySelector('button')?.focus();
}
function closeCourseMenu() {
  courseMenu.value?.hidePopover();
}
function menuKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeCourseMenu();
    document.querySelector<HTMLElement>(`[data-course-id="${menuCourse.value?.id}"]`)?.focus();
    return;
  }
  const nodes = Array.from(courseMenu.value?.querySelectorAll('button') ?? []);
  if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    nodes[
      (nodes.indexOf(document.activeElement as HTMLButtonElement) +
        (event.key === 'ArrowDown' ? 1 : -1) +
        nodes.length) %
        nodes.length
    ]?.focus();
  }
}
watch(
  () => ui.identity,
  () => {
    archive.value = 'active';
  },
);
watch(
  () => [store.courseID, store.searchNavigationID] as const,
  ([id]) => {
    const course = store.state.courses.find((c) => c.id === id);
    if (!course) return;
    if (semester.value && course.semester !== semester.value) semester.value = course.semester;
    if (
      (course.isArchived && archive.value === 'active') ||
      (!course.isArchived && archive.value === 'archived')
    )
      archive.value = 'all';
  },
);
const semesterLabels = computed(() => [
  ...new Set(store.state.courses.map((c) => c.semester).filter(Boolean)),
]);
watch(semesterLabels, (labels) => {
  if (semester.value && !labels.includes(semester.value)) semester.value = '';
});
const courses = computed(() =>
  orderedCourses(store.state).filter(
    (c) =>
      (!semester.value || c.semester === semester.value) &&
      (archive.value === 'all' || c.isArchived === (archive.value === 'archived')),
  ),
);
const materialCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const material of store.state.materials) {
    if (material.courseID) counts.set(material.courseID, (counts.get(material.courseID) ?? 0) + 1);
  }
  return counts;
});
const unassignedTarget = ref(false);
function dragOverLibrary(event: DragEvent) {
  const data = event.dataTransfer;
  if (!data) return;
  const internal = data.types.includes('application/x-teachshelf-ids');
  if (!internal && !data.types.includes('Files')) return;
  event.preventDefault();
  data.dropEffect = internal ? 'move' : 'copy';
  unassignedTarget.value = true;
}
async function drop(e: DragEvent, courseID?: string) {
  e.preventDefault();
  unassignedTarget.value = false;
  const raw = e.dataTransfer?.getData('application/x-teachshelf-ids');
  if (raw) {
    try {
      const ids: unknown = JSON.parse(raw);
      if (
        Array.isArray(ids) &&
        ids.length &&
        ids.every((v) => typeof v === 'string') &&
        (await store.requestLeave())
      )
        await store.change(() => api.moveMaterials(ids, courseID), '资料已移动');
    } catch {
      store.error = '无法读取拖拽的资料';
    }
  } else if (e.dataTransfer?.files.length) {
    const files = Array.from(e.dataTransfer.files);
    await store.run(async () => {
      const r = await api.importDropped(files, { courseID, copy: true });
      await store.refresh();
      if (r.errors.length) store.error = r.errors.join('\n');
      store.status = `已导入 ${r.imported} 份，跳过 ${r.skipped} 份`;
    }, '文件导入完成');
  }
}
</script>
<template>
  <aside class="sidebar">
    <div class="brand">
      <AppSymbol class="brand-symbol" name="books-filled" :size="27" />
      <strong>Teachshell</strong>
    </div>
    <button
      class="library-switch"
      aria-label="切换资料库"
      aria-haspopup="dialog"
      :aria-description="libraryDescription"
      :title="
        catalog.current
          ? libraryDescription + ' · 切换资料库\n' + catalog.current.root
          : '切换资料库'
      "
      :disabled="!!store.busy"
      @click="catalog.show()"
    >
      <template v-if="catalog.current"
        >资料库-“<span class="library-label">{{ catalog.current.name }}</span
        >”</template
      >
      <template v-else>切换资料库</template>
    </button>
    <div class="workspace-links">
      <nav class="workspace-actions" aria-label="工作区">
        <button
          v-for="section in sections"
          :key="section.id"
          :title="section.title"
          :aria-label="section.title"
          :aria-current="section.active ? 'page' : undefined"
          :class="{
            active: section.active,
            'drop-target': section.id === 'all' && unassignedTarget,
          }"
          @click="section.open()"
          @dragover="section.id === 'all' && dragOverLibrary($event)"
          @dragleave="unassignedTarget = false"
          @drop="section.id === 'all' && drop($event)"
        >
          <template v-if="section.id === 'all' && unassignedTarget">
            <AppSymbol name="tray" :size="17" /><span>未分类</span>
          </template>
          <template v-else>
            <AppSymbol :name="section.icon" :size="17" /><span>{{ section.label }}</span>
          </template>
        </button>
      </nav>
      <button
        class="assistant-link"
        :class="{ active: store.route === 'assistant' }"
        :aria-current="store.route === 'assistant' ? 'page' : undefined"
        @click="store.navigate('assistant')"
      >
        <AppSymbol name="sparkles" :size="17" />AI 助手
      </button>
    </div>
    <PluginNavigation v-if="!topNavigation" />
    <div
      v-show="semesterLabels.length"
      class="semester-filter"
      title="按学期标签筛选当前库的课程和资料"
    >
      <span>学期标签</span>
      <select v-choice v-model="semester" aria-label="学期标签" class="semester">
        <option value="">全部标签</option>
        <option v-for="s in semesterLabels" :key="s">{{ s }}</option>
      </select>
    </div>
    <div class="sidebar-section">
      <select v-choice v-model="archive" aria-label="课程状态">
        <option value="active">当前课程</option>
        <option value="archived">已归档课程</option>
        <option value="all">全部课程</option></select
      ><button
        class="icon-button"
        title="新建课程"
        aria-label="新建课程"
        @click="emit('editCourse')"
      >
        <AppSymbol name="plus" :size="16" />
      </button>
    </div>
    <nav class="course-list" aria-label="课程">
      <div
        v-for="c in courses"
        :key="c.id"
        class="course-row"
        :class="{
          active: store.courseID === c.id,
          'insert-before': insertion?.id === c.id && !insertion.after,
          'insert-after': insertion?.id === c.id && insertion.after,
          'course-dragging': draggingCourse === c.id,
        }"
        role="button"
        tabindex="0"
        draggable="true"
        :data-course-id="c.id"
        :aria-current="store.courseID === c.id ? 'page' : undefined"
        :aria-label="c.name"
        :aria-description="`${materialCounts.get(c.id) ?? 0} 份资料`"
        :style="{ '--course-color': c.colorHex }"
        :title="[c.name, c.teacher, c.semester].filter(Boolean).join(' · ')"
        @click="store.navigate('course:' + c.id)"
        @mouseenter="hoveredCourse = c.id"
        @mouseleave="hoveredCourse = ''"
        @dblclick="emit('editCourse', c)"
        @contextmenu.prevent="openCourseMenu(c, $event.clientX, $event.clientY)"
        @keydown="rowKey($event, c)"
        @dragstart="startCourseDrag($event, c)"
        @dragend="clearDrag"
        @dragover.prevent="dragOver($event, c)"
        @drop.prevent.stop="courseDrop($event, c)"
      >
        <CourseSelectionEffect
          :selected="store.courseID === c.id"
          :hovered="hoveredCourse === c.id"
          :enabled="store.state.showCourseSelectionEffect !== false"
          :color="c.colorHex"
        />
        <button
          class="course-marker"
          :title="'编辑课程 ' + c.name"
          :aria-label="'编辑课程 ' + c.name"
          @click.stop="emit('editCourse', c)"
          @dblclick.stop
          @dragstart.prevent
        /><span class="course-label"
          ><span>{{ c.name }}</span
          ><small v-if="c.teacher">{{ c.teacher }}</small></span
        ><Archive v-if="c.isArchived" :size="12" /><span class="count" aria-hidden="true">{{
          materialCounts.get(c.id) ?? 0
        }}</span>
      </div>
      <p v-if="!courses.length" class="sidebar-empty">添加课程，开始整理资料</p>
    </nav>
    <button
      v-if="workbench.pluginSettingsIcon"
      class="plugin-settings-link"
      :class="{ active: pluginSettingsActive }"
      :aria-current="pluginSettingsActive ? 'page' : undefined"
      @click="openPluginSettings"
    >
      <component :is="shortcutSymbols[workbench.pluginSettingsIcon].icon" :size="16" />
      插件设置
    </button>
    <div
      ref="courseMenu"
      popover="auto"
      role="menu"
      aria-label="课程操作"
      class="course-menu"
      @keydown="menuKey"
    >
      <template v-if="menuCourse"
        ><button
          role="menuitem"
          @click="
            closeCourseMenu();
            emit('editCourse', menuCourse);
          "
        >
          编辑课程</button
        ><button
          role="menuitem"
          @click="
            closeCourseMenu();
            store.change(
              () => api.updateCourse(menuCourse!.id, { isArchived: !menuCourse!.isArchived }),
              '课程归档状态已更新',
            );
          "
        >
          {{ menuCourse.isArchived ? '恢复课程' : '归档课程' }}
        </button></template
      >
    </div>
  </aside>
</template>

<style scoped>
.library-switch {
  align-self: flex-start;
  max-width: 100%;
  min-height: 26px;
  margin-bottom: 9px;
  padding: 0 6px;
  gap: 0;
  border: 0;
  background: transparent;
  font-size: 12px;
  color: color-mix(in srgb, var(--text) 75%, var(--sidebar));
}
.library-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 500;
}
.library-switch:is(:hover, :focus-visible):not(:disabled) {
  background: transparent;
  color: var(--accent);
}
.library-switch:hover:not(:disabled) .library-label {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.semester-filter {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
  color: var(--muted);
  font-size: 11px;
  white-space: nowrap;
}
.semester-filter .semester {
  margin: 0;
  min-width: 0;
  flex: 1;
  color: var(--text);
}
.course-row {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  align-items: center;
  cursor: default;
  color: var(--text);
  transition:
    background 160ms ease,
    border-color 200ms ease,
    opacity 160ms ease;
}
.course-row:hover {
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}
.course-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.course-row.insert-before {
  box-shadow: inset 0 2px var(--accent);
}
.course-row.insert-after {
  box-shadow: inset 0 -2px var(--accent);
}
.course-row.course-dragging {
  opacity: 0.45;
}
.course-marker {
  cursor: pointer;
  overflow: hidden;
  padding: 0;
  min-height: 0;
  border: 0;
}
.course-marker:is(:hover, :focus-visible) {
  background: var(--course-color);
}
.course-marker:focus-within {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.course-menu {
  position: fixed;
  inset: auto;
  margin: 0;
  padding: 5px;
  width: 180px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--bg);
  color: var(--text);
  box-shadow: 0 8px 24px #0002;
}
.course-menu button {
  width: 100%;
  justify-content: flex-start;
  border: 0;
  background: transparent;
}
.course-menu button:is(:hover, :focus-visible) {
  background: var(--selection);
}
.workspace-links {
  flex: none;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border);
}
.workspace-actions {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 0 -4px 7px;
  gap: 1px;
}
.workspace-actions button {
  flex-direction: column;
  min-width: 0;
  height: 48px;
  gap: 4px;
  padding: 4px 0;
  border: 0;
  background: transparent;
  font-size: 11px;
}
.workspace-actions button > * {
  pointer-events: none;
}
.workspace-actions .drop-target {
  outline: 1px dashed var(--accent);
  outline-offset: -1px;
  background: var(--selection);
}
.workspace-links .active,
.workspace-actions .drop-target {
  color: var(--accent);
}
.workspace-links .active .app-symbol {
  stroke-width: 1.65;
}
.assistant-link {
  width: 100%;
  min-height: 34px;
  border-color: color-mix(in srgb, var(--accent) 12%, transparent);
  background: color-mix(in srgb, var(--accent) 5%, transparent);
  font-size: 12px;
  font-weight: 500;
}
.assistant-link .app-symbol {
  color: var(--accent);
}
.assistant-link:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
.plugin-settings-link {
  flex: none;
  justify-content: flex-start;
  margin: 6px 0 10px;
  border: 0;
  background: transparent;
  font-size: 12px;
}
.workspace-links button svg {
  transition: transform 160ms ease;
}
.workspace-links button:hover svg {
  transform: scale(1.06);
}
@media (prefers-reduced-motion: reduce) {
  .course-row,
  .workspace-links button svg {
    transition: none;
  }
  .workspace-links button:hover svg {
    transform: none;
  }
}
.course-row > :not(.course-selection-effect) {
  position: relative;
  z-index: 1;
}
</style>
