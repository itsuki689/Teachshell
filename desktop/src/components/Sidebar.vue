<script setup lang="ts">
const api = window.teachshelf;
import { computed, nextTick, ref, watch } from 'vue';
import {
  Archive,
  Bell,
  CalendarDays,
  ClipboardList,
  ChevronsUpDown,
  GraduationCap,
  LibraryBig,
} from 'lucide-vue-next';
import { orderedCourses } from '../../shared/course-order';
import CourseSelectionEffect from './CourseSelectionEffect.vue';
import PluginNavigation from './plugins/PluginNavigation.vue';
import { shortcutSymbols } from './plugins/PluginShortcutOptions.vue';
import AppSymbol from './AppSymbol.vue';
import type { Course } from '../../shared/model';
import { useLibrary } from '../stores/library';
import { useLibraryCatalog } from '../stores/library-catalog';
import { useWorkspaceUI } from '../stores/workspace-ui';
import { usePluginWorkbench } from '../stores/plugin-workbench';
import { storeToRefs } from 'pinia';
defineProps<{ topNavigation?: boolean }>();
const store = useLibrary();
const catalog = useLibraryCatalog();
const emit = defineEmits<{ editCourse: [course?: Course] }>();
const ui = useWorkspaceUI();
const workbench = usePluginWorkbench();
const pluginSettingsActive = computed(
  () => store.route === 'settings' && ui.settingsTab === 'plugins',
);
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
const nav = [
  { id: 'all', title: '全部资料', icon: 'tray-full' },
  { id: 'favorites', title: '我的收藏', icon: 'star' },
  { id: 'recent', title: '最近打开', icon: 'clock' },
  { id: 'unassigned', title: '未分类', icon: 'tray' },
  { id: 'homework', title: '作业文件夹', icon: 'folder' },
  { id: 'pending', title: '待完成计划', icon: 'checklist' },
];
async function drop(e: DragEvent, courseID?: string) {
  e.preventDefault();
  const raw = e.dataTransfer?.getData('application/x-teachshelf-ids');
  if (raw) {
    try {
      const ids = JSON.parse(raw);
      if (Array.isArray(ids) && ids.every((v) => typeof v === 'string'))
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
      :aria-description="catalog.current && catalog.currentKindLabel + ' · ' + catalog.current.name"
      :title="
        catalog.current
          ? catalog.current.name + ' · 切换资料库\n' + catalog.current.root
          : '切换资料库'
      "
      :disabled="!!store.busy"
      @click="catalog.show()"
    >
      <GraduationCap v-if="catalog.current?.kind === 'semester'" :size="19" />
      <LibraryBig v-else :size="19" />
      <span class="library-label">
        <small
          >{{ catalog.currentKindLabel || '资料库'
          }}{{
            catalog.current?.currentSemester
              ? ' · 当前学期'
              : catalog.current?.archived
                ? ' · 已归档'
                : ''
          }}</small
        >
        <span>{{ catalog.current?.name || '切换资料库' }}</span>
      </span>
      <ChevronsUpDown :size="15" />
    </button>
    <div class="study-links">
      <button
        class="today-link"
        aria-label="今日概览"
        :aria-current="store.route === 'today' ? 'page' : undefined"
        @click="store.navigate('today')"
      >
        <CalendarDays :size="17" />今日概览
      </button>
      <button
        class="today-link"
        aria-label="作业中心"
        :aria-current="store.route === 'assignments' ? 'page' : undefined"
        @click="store.navigate('assignments')"
      >
        <ClipboardList :size="17" />作业中心
      </button>
    </div>
    <nav class="shortcuts" aria-label="快捷入口">
      <button
        v-for="n in nav"
        :key="n.id"
        :title="n.title"
        :aria-label="n.title"
        :aria-current="store.route === n.id ? 'page' : undefined"
        :class="{ active: store.route === n.id }"
        @click="store.navigate(n.id)"
        @dragover.prevent
        @drop="n.id === 'unassigned' && drop($event)"
      >
        <AppSymbol :name="n.icon" :size="18" />
      </button>
    </nav>
    <nav
      class="paired-nav"
      :class="{ 'with-plugin-settings': !!workbench.pluginSettingsIcon }"
      aria-label="工作区"
    >
      <button
        :class="{ active: store.route === 'plans' || store.route === 'timetable' }"
        :aria-current="store.route === 'plans' || store.route === 'timetable' ? 'page' : undefined"
        @click="ui.openSchedule()"
      >
        <AppSymbol name="calendar" :size="17" />计划</button
      ><button
        :class="{ active: store.route === 'reminders' }"
        :aria-current="store.route === 'reminders' ? 'page' : undefined"
        @click="store.navigate('reminders')"
      >
        <Bell :size="17" />提醒</button
      ><button
        :class="{ active: store.route === 'assistant' }"
        :aria-current="store.route === 'assistant' ? 'page' : undefined"
        @click="store.navigate('assistant')"
      >
        <AppSymbol name="sparkles" :size="17" />AI 助手
      </button>
      <button
        v-if="workbench.pluginSettingsIcon"
        :class="{ active: pluginSettingsActive }"
        :aria-current="pluginSettingsActive ? 'page' : undefined"
        @click="openPluginSettings"
      >
        <component :is="shortcutSymbols[workbench.pluginSettingsIcon].icon" :size="17" />插件设置
      </button>
    </nav>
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
.sidebar .brand {
  padding: 18px 6px 14px;
}
.library-switch,
.today-link {
  justify-content: flex-start;
  min-height: 34px;
  padding: 0 10px;
  gap: 9px;
  font-weight: 550;
}
.library-switch {
  min-height: 48px;
  margin-bottom: 8px;
}
.library-label {
  min-width: 0;
  display: grid;
  gap: 2px;
  flex: 1;
  text-align: left;
}
.library-label small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted);
  font-size: 11px;
  font-weight: 400;
}
.library-label span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.library-switch svg:first-child,
.today-link svg {
  color: var(--accent);
}
.library-switch svg:last-child {
  color: var(--muted);
}
.study-links {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px;
}
.today-link {
  justify-content: center;
  padding: 0 3px;
  gap: 5px;
  font-size: 13px;
  background: transparent;
  border-color: transparent;
  margin-bottom: 3px;
}
.today-link[aria-current] {
  color: var(--accent);
  background: var(--selection);
}
.semester-filter {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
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
.shortcuts button svg {
  transition: transform 160ms ease;
}
.shortcuts button:hover svg {
  transform: scale(1.06);
}
@media (prefers-reduced-motion: reduce) {
  .course-row,
  .shortcuts button svg {
    transition: none;
  }
}
.course-row > :not(.course-selection-effect) {
  position: relative;
  z-index: 1;
}
</style>
