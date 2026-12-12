<script setup lang="ts">
const api = window.teachshelf;
import './styles/scroll-elasticity.css';
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  PanelLeft,
  Folder,
  X,
} from 'lucide-vue-next';
import type { Course, StudyTask } from '../shared/model';
import { useLibrary } from './stores/library';
import { useLibraryCatalog } from './stores/library-catalog';
import LibraryDialog from './components/LibraryDialog.vue';
import ReminderLink from './components/ReminderLink.vue';
import PluginPageOutlet from './components/plugins/PluginPageOutlet.vue';
import PluginWorkbenchView from './components/plugins/PluginWorkbenchView.vue';
import PluginNavigation from './components/plugins/PluginNavigation.vue';
import { usePluginWorkbench, workbenchRoute } from './stores/plugin-workbench';
import Sidebar from './components/Sidebar.vue';
import CourseEditor from './components/CourseEditor.vue';
import ImportDialog from './components/ImportDialog.vue';
import Modal from './components/Modal.vue';
import WebsiteDialog from './components/WebsiteDialog.vue';
import TaskEditor from './components/TaskEditor.vue';
import WorkspaceSearch from './components/WorkspaceSearch.vue';
import WorkspaceToolbar from './components/WorkspaceToolbar.vue';
import AppearanceHost from './components/AppearanceHost.vue';
import { useWorkspaceUI } from './stores/workspace-ui';
const ui = useWorkspaceUI();
import type { ToolbarRequest } from '../shared/toolbar';
import type { WorkspaceSearchResult } from '../shared/workspace-search';
import LibraryView from './views/LibraryView.vue';
import PlansView from './views/PlansView.vue';
import TimetableView from './views/TimetableView.vue';
import HomeworkView from './views/HomeworkView.vue';
import ChatView from './views/ChatView.vue';
import SettingsView from './views/SettingsView.vue';
import RemindersView from './views/RemindersView.vue';
const hasAPI = !!api;
const workbench = usePluginWorkbench();
const topNavigation = computed(() => workbench.layout?.manifest.layout?.navigation === 'top');
const leftSidebar = ref(true),
  topSidebar = ref(false);
const sidebarVisible = computed({
  get: () => (topNavigation.value ? topSidebar.value : leftSidebar.value),
  set: (value: boolean) => {
    if (topNavigation.value) topSidebar.value = value;
    else leftSidebar.value = value;
  },
});
const sidebarWidth = ref<number>();
try {
  const saved = Number(localStorage.getItem('teachshell.sidebar-width'));
  if (saved >= 210 && saved <= 300) sidebarWidth.value = saved;
} catch {
  /* Display preferences are optional. */
}
const resizingSidebar = ref(false);
function setSidebarWidth(width: number) {
  sidebarWidth.value = Math.max(210, Math.min(300, width));
}
function saveSidebarWidth() {
  try {
    localStorage.setItem('teachshell.sidebar-width', String(sidebarWidth.value));
  } catch {
    /* Keep in-memory preference. */
  }
}
function resizeSidebar(event: PointerEvent) {
  if (event.button !== 0) return;
  event.preventDefault();
  const handle = event.currentTarget as HTMLElement;
  handle.setPointerCapture(event.pointerId);
  resizingSidebar.value = true;
}
function moveSidebar(event: PointerEvent) {
  if (resizingSidebar.value) setSidebarWidth(event.clientX);
}
function finishSidebarResize() {
  if (!resizingSidebar.value) return;
  resizingSidebar.value = false;
  saveSidebarWidth();
}
function resizeSidebarKey(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  setSidebarWidth(
    event.key === 'Home'
      ? 210
      : event.key === 'End'
        ? 300
        : (sidebarWidth.value ?? 235) + (event.key === 'ArrowRight' ? 10 : -10),
  );
  saveSidebarWidth();
}
const AssignmentView = defineAsyncComponent(() => import('./views/AssignmentView.vue'));
const TodayView = defineAsyncComponent(() => import('./views/TodayView.vue'));
const catalog = useLibraryCatalog();
const store = useLibrary(),
  courseEditor = ref<Course | null | undefined>(undefined),
  showImport = ref(false),
  showWebsite = ref(false),
  websiteKind = ref<'teaching' | 'timetable'>('teaching'),
  showTask = ref(false),
  taskInitialDate = ref<string>(),
  taskInitialCourseID = ref<string>(),
  searchedTask = ref<StudyTask | undefined>(),
  settingsView = ref<InstanceType<typeof SettingsView>>(),
  homeworkView = ref<InstanceType<typeof HomeworkView>>(),
  chatView = ref<InstanceType<typeof ChatView>>(),
  searchControl = ref<InstanceType<typeof WorkspaceSearch>>(),
  loaded = ref(false);
const releases: (() => void)[] = [];
watch(
  () => store.route,
  () => {
    topSidebar.value = false;
  },
);
watch(topNavigation, () => {
  topSidebar.value = false;
});
watch(
  () => store.workspaceID,
  (_value, previous) => {
    if (!previous) return;
    courseEditor.value = undefined;
    showImport.value = showWebsite.value = showTask.value = false;
    searchedTask.value = undefined;
  },
  { flush: 'sync' },
);
function openWebsite(kind: 'teaching' | 'timetable' = 'teaching') {
  websiteKind.value = kind;
  showWebsite.value = true;
}
async function refreshCurrentPage(): Promise<boolean> {
  const workspace = store.workspaceID,
    route = store.route;
  // Read local files through the main process, keeping navigation, filters and drafts intact.
  const result = await store.change(() => api.sync(), '本地资料已同步');
  if (!result || workspace !== store.workspaceID || route !== store.route) return false;
  const view =
    route === 'settings'
      ? settingsView.value
      : route === 'homework'
        ? homeworkView.value
        : route === 'assistant'
          ? chatView.value
          : undefined;
  if (view && !(await view.refresh())) return false;
  if (workspace !== store.workspaceID || route !== store.route) return false;
  store.status = '当前页面已刷新';
  return true;
}
async function toolbarAction(action: ToolbarRequest): Promise<boolean> {
  if (!store.snapshot || store.busy || document.querySelector('[role=dialog]')) return false;
  const workspace = store.workspaceID;
  if (
    ['create-course', 'create-plan', 'connect-website', 'update', 'import'].includes(action) &&
    !(await store.requestLeave())
  )
    return false;
  // Confirmation can run while the workspace or live eligibility changes.
  if (workspace !== store.workspaceID || store.busy || document.querySelector('[role=dialog]'))
    return false;
  if (action === 'schedule') {
    return ui.openSchedule();
  }
  if (action === 'update') {
    return refreshCurrentPage();
  } else if (action === 'create-course') editCourse();
  else if (action === 'create-plan') {
    taskInitialDate.value = ['plans', 'timetable'].includes(store.route) ? ui.day : undefined;
    taskInitialCourseID.value =
      store.route === 'timetable' ? ui.scheduleFilters.courseID : undefined;
    showTask.value = true;
  } else if (action === 'connect-website') openWebsite();
  else if (action === 'import') showImport.value = true;
  else if (action === 'settings') {
    const previous = store.route;
    if (store.route === 'settings') {
      if (store.canGoBack) await store.goBack();
      else await store.navigate('all');
    } else await store.navigate('settings');
    return previous !== store.route;
  } else {
    const route = (
      {
        schedule: 'plans',
        allMaterials: 'all',
        favorites: 'favorites',
        recent: 'recent',
        homework: 'homework',
        pendingTasks: 'pending',
      } as Record<string, string>
    )[action];
    return route ? store.navigate(route) : false;
  }
  return true;
}
function editCourse(course?: Course) {
  courseEditor.value = course ?? null;
}
async function activateSearch(result: WorkspaceSearchResult): Promise<boolean> {
  if (store.busy || document.querySelector('[role=dialog]')) return false;
  const workspace = store.workspaceID;
  if (!workspace) return false;
  if (result.libraryID) {
    const entry = catalog.items.find((item) => item.id === result.libraryID);
    if (!entry || !(await store.requestSwitch()) || workspace !== store.workspaceID) return false;
    const next = await store.run(
      () => api.switchLibrary(entry.id, workspace),
      '已打开「' + entry.name + '」',
      false,
    );
    if (!next) return false;
    store.accept(next);
    // The change event can precede the IPC reply. Never resolve by item ID alone.
    if (next.workspaceID !== store.workspaceID || entry.root !== store.snapshot?.root) return false;
    await nextTick();
    if (next.workspaceID !== store.workspaceID) return false;
  }
  const records =
    result.kind === 'material'
      ? store.state.materials
      : result.kind === 'course'
        ? store.state.courses
        : store.state.tasks;
  if (!records.some((item) => item.id === result.id)) {
    store.error = '此搜索结果已移除，请重新搜索。';
    return false;
  }
  if (result.kind === 'material') {
    if (!(await store.revealMaterial(result.id))) return false;
  } else if (result.kind === 'course') {
    if (!(await store.navigate('course:' + result.id))) return false;
    store.searchNavigationID++;
  } else {
    if (!(await store.requestLeave())) return false;
    const task = store.state.tasks.find((t) => t.id === result.id);
    if (!task) return false;
    searchedTask.value = task;
  }
  return true;
}
function menu(action: string) {
  // Native menu accelerators can reach the renderer while a modal is open.
  if (store.busy || document.querySelector('[role=dialog]')) return;
  switch (action) {
    case 'libraries':
      catalog.show();
      break;
    case 'today':
      void store.navigate('today');
      break;
    case 'restore-default-workbench':
      workbench.clear();
      break;
    case 'search':
      searchControl.value?.focus();
      break;
    case 'back':
      void store.goBack();
      break;
    case 'forward':
      void store.goForward();
      break;
    case 'new-course':
    case 'create-course':
      void toolbarAction('create-course');
      break;
    case 'import':
    case 'import-files':
      void toolbarAction('import');
      break;
    case 'settings':
      store.navigate('settings');
      break;
    case 'all':
      store.navigate('all');
      break;
    case 'plans':
      void ui.openSchedule();
      break;
    case 'ai':
      store.navigate('assistant');
      break;
    case 'reminders':
      store.navigate('reminders');
      break;
    case 'new-task':
    case 'new-plan':
      void toolbarAction('create-plan');
      break;
    case 'open-library':
      void store.chooseLibrary(false);
      break;
    case 'import-library':
      void store.chooseLibrary(true);
      break;
    case 'sync':
      void store.change(() => api.sync(), '资料库已同步');
      break;
  }
}
function key(e: KeyboardEvent) {
  if (document.querySelector('[role=dialog]')) return;
  if (
    !document.querySelector('[role=dialog]') &&
    ((e.altKey && e.key === 'ArrowLeft') || ((e.metaKey || e.ctrlKey) && e.key === '['))
  ) {
    e.preventDefault();
    void store.goBack();
    return;
  }
  if (
    !document.querySelector('[role=dialog]') &&
    ((e.altKey && e.key === 'ArrowRight') || ((e.metaKey || e.ctrlKey) && e.key === ']'))
  ) {
    e.preventDefault();
    void store.goForward();
    return;
  }
  if (!(e.metaKey || e.ctrlKey)) return;
  if (e.key.toLowerCase() === 'k') {
    e.preventDefault();
    menu('search');
    return;
  }
  if (e.key.toLowerCase() === 'o') {
    e.preventDefault();
    menu('import');
  }
  if (e.key.toLowerCase() === 'n') {
    e.preventDefault();
    menu(e.shiftKey ? 'new-plan' : 'new-course');
  }
  if (e.key === ',') {
    e.preventDefault();
    menu('settings');
  }
}
onMounted(async () => {
  if (!api) {
    store.error = '此界面需要从 Electron 桌面应用启动，请运行 npm run dev 或安装应用。';
    loaded.value = true;
    return;
  }
  releases.push(api.onChanged(store.accept), api.onMenu(menu), workbench.start());
  window.addEventListener('keydown', key);
  await store.refresh();
  const settings = await store.read(
    () => api.settings(),
    '本地资料库已就绪',
    () => !store.settings,
  );
  if (settings) store.settings = settings;
  loaded.value = true;
});
onUnmounted(() => {
  releases.forEach((fn) => fn());
  window.removeEventListener('keydown', key);
});
</script>
<template>
  <div
    class="app-shell"
    :class="{ 'sidebar-collapsed': !sidebarVisible, 'resizing-sidebar': resizingSidebar }"
    :style="sidebarWidth ? { '--sidebar-width': sidebarWidth + 'px' } : undefined"
  >
    <div class="titlebar">
      <div class="titlebar-sidebar">
        <button
          class="icon-button"
          :aria-label="sidebarVisible ? '隐藏侧栏' : '显示侧栏'"
          :title="sidebarVisible ? '隐藏侧栏' : '显示侧栏'"
          :aria-expanded="sidebarVisible"
          aria-controls="workspace-sidebar"
          @click="sidebarVisible = !sidebarVisible"
        >
          <PanelLeft :size="19" />
        </button>
      </div>
      <div class="titlebar-actions">
        <div class="history-navigation" role="group" aria-label="页面导航">
          <button
            class="icon-button"
            aria-label="后退"
            title="后退 · ⌘ / Ctrl ["
            :disabled="!store.canGoBack"
            @click="store.goBack()"
          >
            <ChevronLeft :size="17" />
          </button>
          <button
            class="icon-button"
            aria-label="前进"
            title="前进 · ⌘ / Ctrl ]"
            :disabled="!store.canGoForward"
            @click="store.goForward()"
          >
            <ChevronRight :size="17" />
          </button>
        </div>
        <WorkspaceSearch ref="searchControl" :activate="activateSearch" />
        <AppearanceHost /><WorkspaceToolbar :activate="toolbarAction" />
      </div>
    </div>
    <PluginNavigation v-if="topNavigation" top />
    <div v-if="store.snapshot" :key="store.workspaceID" class="app-body">
      <Transition name="sidebar-slide"
        ><div v-show="sidebarVisible" id="workspace-sidebar" class="sidebar-shell">
          <Sidebar :top-navigation="topNavigation" @edit-course="editCourse" />
          <div
            class="sidebar-resizer"
            role="separator"
            aria-label="调整侧栏宽度"
            aria-orientation="vertical"
            :aria-valuenow="sidebarWidth ?? 235"
            :aria-valuemin="210"
            :aria-valuemax="300"
            tabindex="0"
            @pointerdown="resizeSidebar"
            @pointermove="moveSidebar"
            @pointerup="finishSidebarResize"
            @lostpointercapture="finishSidebarResize"
            @keydown="resizeSidebarKey"
          /></div
      ></Transition>
      <main class="main-pane">
        <PluginWorkbenchView
          v-if="store.route === workbenchRoute && workbench.layout"
          :key="workbench.layout.manifest.id + '/' + workbench.layout.manifest.version"
          @website="openWebsite('timetable')"
        />
        <PluginPageOutlet
          v-else-if="workbench.activePage"
          :key="workbench.activePage.pageID + '/' + workbench.activePage.sessionVersion"
          :page="workbench.activePage"
        />
        <AssignmentView v-else-if="store.route === 'assignments'" />
        <TodayView v-else-if="store.route === 'today'" :library-name="catalog.current?.name" />
        <LibraryView
          v-else-if="
            ![
              'plans',
              'pending',
              'timetable',
              'homework',
              'assistant',
              'settings',
              'reminders',
            ].includes(store.route)
          "
          :key="store.route + ':' + store.searchNavigationID"
          @import="showImport = true"
          @edit-course="editCourse"
          @website="openWebsite()"
        /><PlansView
          v-else-if="store.route === 'plans' || store.route === 'pending'"
        /><TimetableView
          v-else-if="store.route === 'timetable'"
          @website="openWebsite('timetable')"
        /><HomeworkView ref="homeworkView" v-else-if="store.route === 'homework'" /><SettingsView
          ref="settingsView"
          v-else-if="store.route === 'settings'"
          @website="openWebsite()"
        /><RemindersView v-else-if="store.route === 'reminders'" /><ChatView
          ref="chatView"
          v-show="store.route === 'assistant'"
        />
        <footer class="statusbar">
          <LoaderCircle v-if="store.busy || store.reading" :size="12" class="spinning" /><span
            v-else
            class="status-dot"
          /><span>{{ store.status }}</span
          ><span class="spacer" /><span
            >{{ store.state.courses.length }} 门课程 ·
            {{ store.state.materials.length }} 份资料</span
          ><span class="status-separator" /><span>本地资料库</span
          ><button
            class="status-folder icon-button"
            aria-label="打开资料库文件夹"
            title="打开资料库文件夹"
            @click="store.run(() => api.revealLibrary(), '资料库文件夹已打开')"
          >
            <Folder :size="14" />
          </button>
        </footer>
      </main>
    </div>
    <div v-else class="startup-state">
      <LoaderCircle v-if="!loaded" :size="30" class="spinning" /><AlertCircle v-else :size="30" />
      <h1>{{ loaded ? '资料库未能打开' : '正在打开课屿' }}</h1>
      <p>{{ loaded ? '请检查资料库路径和访问权限，再重新打开。' : '正在读取本地课程与资料…' }}</p>
      <button v-if="loaded && hasAPI" @click="store.chooseLibrary(false)">
        选择 Desktop 资料库
      </button>
    </div>
    <div v-if="store.error" class="error-toast" role="alert">
      <AlertCircle :size="18" />
      <div>
        <strong>操作未完成</strong>
        <p>{{ store.error }}</p>
      </div>
      <button class="icon-button" aria-label="关闭错误提示" @click="store.error = ''">
        <X :size="17" />
      </button>
    </div>
    <ReminderLink v-if="hasAPI" />
    <TaskEditor v-if="searchedTask" :task="searchedTask" @close="searchedTask = undefined" />
    <CourseEditor
      v-if="courseEditor !== undefined"
      :course="courseEditor ?? undefined"
      @close="courseEditor = undefined"
    /><ImportDialog v-if="showImport" @close="showImport = false" /><TaskEditor
      v-if="showTask"
      :initial-date="taskInitialDate"
      :initial-preset="taskInitialDate ? 'timed' : undefined"
      :initial-course-i-d="taskInitialCourseID"
      @close="showTask = false"
    /><WebsiteDialog
      v-if="showWebsite"
      :initial-kind="websiteKind"
      @close="showWebsite = false"
    /><LibraryDialog v-if="catalog.visible" /><Modal
      v-if="store.confirmRequest"
      :title="store.confirmRequest.title"
      @close="store.decide(false)"
      ><p class="confirm-detail">{{ store.confirmRequest.detail }}</p>
      <div class="dialog-actions">
        <span class="spacer" /><button @click="store.decide(false)">取消</button
        ><button class="primary" @click="store.decide(true)">
          {{ store.confirmRequest.action }}
        </button>
      </div></Modal
    >
  </div>
</template>
<style>
.sidebar-shell {
  flex: 0 0 var(--sidebar-width);
  min-width: 0;
  overflow: hidden;
  position: relative;
}
.sidebar-shell > .sidebar {
  height: 100%;
  border-right: 0;
  backdrop-filter: blur(24px) saturate(1.1);
}
.sidebar-resizer {
  position: absolute;
  inset: 0 0 0 auto;
  width: 5px;
  cursor: col-resize;
  touch-action: none;
  border-right: 1px solid var(--border);
}
.sidebar-resizer:hover,
.sidebar-resizer:focus-visible {
  background: color-mix(in srgb, var(--accent) 20%, transparent);
  outline: 0;
}
.sidebar-slide-enter-active,
.sidebar-slide-leave-active {
  transition:
    flex-basis 240ms cubic-bezier(0.2, 0.7, 0.2, 1),
    opacity 200ms ease;
}
.sidebar-slide-enter-from,
.sidebar-slide-leave-to {
  flex-basis: 0;
  opacity: 0;
}
.titlebar-sidebar {
  transition: flex-basis 240ms cubic-bezier(0.2, 0.7, 0.2, 1);
}
.resizing-sidebar {
  cursor: col-resize;
  user-select: none;
}
.resizing-sidebar .titlebar-sidebar {
  transition: none;
}
.statusbar .status-folder {
  width: 23px;
  height: 22px;
  min-height: 0;
  color: var(--muted);
}
@media (prefers-reduced-motion: reduce) {
  .sidebar-slide-enter-active,
  .sidebar-slide-leave-active,
  .titlebar-sidebar {
    transition: none;
  }
}
</style>
