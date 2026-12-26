import { onMounted, onUnmounted } from 'vue';
import type { ToolbarRequest } from '../../shared/toolbar';
import { useLibrary } from '../stores/library';
import { useLibraryCatalog } from '../stores/library-catalog';
import { usePluginWorkbench } from '../stores/plugin-workbench';
import { useWorkspaceUI } from '../stores/workspace-ui';

export function useWorkspaceShortcuts(
  toolbarAction: (action: ToolbarRequest) => Promise<boolean>,
  focusSearch: () => void,
) {
  const api = window.teachshelf;
  const store = useLibrary();
  const catalog = useLibraryCatalog();
  const workbench = usePluginWorkbench();
  const ui = useWorkspaceUI();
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
        focusSearch();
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
        void store.navigate('settings');
        break;
      case 'all':
        void store.navigate('all');
        break;
      case 'plans':
        void ui.openSchedule();
        break;
      case 'ai':
        void store.navigate('assistant');
        break;
      case 'reminders':
        void store.navigate('reminders');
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
    if ((e.altKey && e.key === 'ArrowLeft') || ((e.metaKey || e.ctrlKey) && e.key === '[')) {
      e.preventDefault();
      void store.goBack();
      return;
    }
    if ((e.altKey && e.key === 'ArrowRight') || ((e.metaKey || e.ctrlKey) && e.key === ']')) {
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

  let release: (() => void) | undefined;
  onMounted(() => {
    if (!api) return;
    release = api.onMenu(menu);
    window.addEventListener('keydown', key);
  });
  onUnmounted(() => {
    release?.();
    window.removeEventListener('keydown', key);
  });
}
