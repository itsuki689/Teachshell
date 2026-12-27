<script setup lang="ts">
import './styles/scroll-elasticity.css';
import { defineAsyncComponent, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  PanelLeft,
  Folder,
  X,
} from 'lucide-vue-next';
import { useLibrary } from './stores/library';
import { useLibraryCatalog } from './stores/library-catalog';
import ReminderLink from './components/ReminderLink.vue';
import PluginPageOutlet from './components/plugins/PluginPageOutlet.vue';
import PluginWorkbenchView from './components/plugins/PluginWorkbenchView.vue';
import PluginNavigation from './components/plugins/PluginNavigation.vue';
import { usePluginWorkbench, workbenchRoute } from './stores/plugin-workbench';
import Sidebar from './components/Sidebar.vue';
import WorkspaceSearch from './components/WorkspaceSearch.vue';
import WorkspaceToolbar from './components/WorkspaceToolbar.vue';
import AppearanceHost from './components/AppearanceHost.vue';
import LibraryView from './views/LibraryView.vue';
import PlansView from './views/PlansView.vue';
import TimetableView from './views/TimetableView.vue';
import HomeworkView from './views/HomeworkView.vue';
import ChatView from './views/ChatView.vue';
import SettingsView from './views/SettingsView.vue';
import RemindersView from './views/RemindersView.vue';
import WorkspaceDialogs from './components/WorkspaceDialogs.vue';
import { useWorkspaceActions } from './composables/useWorkspaceActions';
import { useWorkspaceShortcuts } from './composables/useWorkspaceShortcuts';
import { useWorkspaceSidebar } from './composables/useWorkspaceSidebar';

const api = window.teachshelf;
const hasAPI = !!api;
const store = useLibrary();
const workbench = usePluginWorkbench();
const AssignmentView = defineAsyncComponent(() => import('./views/AssignmentView.vue'));
const TodayView = defineAsyncComponent(() => import('./views/TodayView.vue'));
const catalog = useLibraryCatalog();

const {
  topNavigation,
  sidebarVisible,
  sidebarWidth,
  resizingSidebar,
  resizeSidebar,
  moveSidebar,
  finishSidebarResize,
  resizeSidebarKey,
} = useWorkspaceSidebar();
const {
  dialog,
  settingsView,
  homeworkView,
  chatView,
  toolbarAction,
  activateSearch,
  editCourse,
  openWebsite,
  openImport,
} = useWorkspaceActions();
const searchControl = shallowRef<InstanceType<typeof WorkspaceSearch>>();
useWorkspaceShortcuts(toolbarAction, () => searchControl.value?.focus());

const loaded = ref(false);
const releases: (() => void)[] = [];
onMounted(async () => {
  if (!api) {
    store.error = '此界面需要从 Electron 桌面应用启动，请运行 npm run dev 或安装应用。';
    loaded.value = true;
    return;
  }
  releases.push(api.onChanged(store.accept), workbench.start());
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
          :key="(store.courseID ?? 'global') + ':' + store.searchNavigationID"
          @import="openImport"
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
          /><span role="status">{{ store.statusText }}</span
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
    <WorkspaceDialogs v-model="dialog" />
  </div>
</template>
<style scoped>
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
