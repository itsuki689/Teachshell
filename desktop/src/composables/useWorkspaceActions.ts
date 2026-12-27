import { nextTick, shallowRef, watch } from 'vue';
import type { Course, StudyTask } from '../../shared/model';
import type { ToolbarRequest } from '../../shared/toolbar';
import type { WorkspaceSearchResult } from '../../shared/workspace-search';
import { useLibrary } from '../stores/library';
import { useLibraryCatalog } from '../stores/library-catalog';
import { useWorkspaceUI } from '../stores/workspace-ui';
import type ChatView from '../views/ChatView.vue';
import type HomeworkView from '../views/HomeworkView.vue';
import type SettingsView from '../views/SettingsView.vue';

export type WorkspaceDialog =
  | { kind: 'course'; course?: Course }
  | { kind: 'import' }
  | { kind: 'website'; initialKind: 'teaching' | 'timetable' }
  | { kind: 'task'; task?: StudyTask; initialDate?: string; initialCourseID?: string };

const toolbarRoutes: Partial<Record<ToolbarRequest, string>> = {
  reminders: 'reminders',
  allMaterials: 'all',
  favorites: 'favorites',
  recent: 'recent',
  homework: 'homework',
  pendingTasks: 'pending',
};

export function useWorkspaceActions() {
  const api = window.teachshelf;
  const store = useLibrary();
  const catalog = useLibraryCatalog();
  const ui = useWorkspaceUI();
  const dialog = shallowRef<WorkspaceDialog>();
  const settingsView = shallowRef<InstanceType<typeof SettingsView>>();
  const homeworkView = shallowRef<InstanceType<typeof HomeworkView>>();
  const chatView = shallowRef<InstanceType<typeof ChatView>>();
  watch(
    () => store.workspaceID,
    () => {
      dialog.value = undefined;
    },
    { flush: 'sync' },
  );

  function editCourse(course?: Course) {
    dialog.value = { kind: 'course', course };
  }
  function openWebsite(initialKind: 'teaching' | 'timetable' = 'teaching') {
    dialog.value = { kind: 'website', initialKind };
  }
  function openImport() {
    dialog.value = { kind: 'import' };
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
      dialog.value = {
        kind: 'task',
        initialDate: ['plans', 'timetable'].includes(store.route) ? ui.day : undefined,
        initialCourseID: store.route === 'timetable' ? ui.scheduleFilters.courseID : undefined,
      };
    } else if (action === 'connect-website') openWebsite();
    else if (action === 'import') openImport();
    else if (action === 'settings') {
      const previous = store.route;
      if (store.route === 'settings') {
        if (store.canGoBack) await store.goBack();
        else await store.navigate('all');
      } else await store.navigate('settings');
      return previous !== store.route;
    } else {
      const route = toolbarRoutes[action];
      return route ? store.navigate(route) : false;
    }
    return true;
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
      if (next.workspaceID !== store.workspaceID || entry.root !== store.snapshot?.root)
        return false;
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
      dialog.value = { kind: 'task', task };
    }
    return true;
  }

  return {
    dialog,
    settingsView,
    homeworkView,
    chatView,
    toolbarAction,
    activateSearch,
    editCourse,
    openWebsite,
    openImport,
  };
}
