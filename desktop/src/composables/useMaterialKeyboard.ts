import { onMounted, onUnmounted, type Ref } from 'vue';
import type { MaterialBrowser } from './useMaterialBrowser';
import type { MaterialSelection } from './useMaterialSelection';
import type { MaterialFileActions } from './useMaterialFileActions';
import { useLibrary } from '../stores/library';

export function useMaterialKeyboard(
  canvas: Ref<HTMLElement | undefined>,
  { browserRows, expandedFolders, toggleExpanded, openFolder }: MaterialBrowser,
  { selectedMaterial, moveSelection, selectAll, inspectorVisible, setInspector }: MaterialSelection,
  { copyFiles, quickLook, showContext, showPreview, remove }: MaterialFileActions,
) {
  const store = useLibrary();
  function key(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    const row = target?.closest<HTMLElement>('[data-browser-id]');
    const control = target?.closest(
      'input,textarea,select,button,a,[role="button"],[role="menuitem"],[role="menuitemradio"],[contenteditable]:not([contenteditable="false"])',
    );
    if (
      e.defaultPrevented ||
      e.isComposing ||
      e.keyCode === 229 ||
      store.busy ||
      document.querySelector('[role="dialog"]')
    )
      return;
    if (
      e.key === 'Escape' &&
      inspectorVisible.value &&
      (target === document.body || target.closest('.library-workspace'))
    ) {
      e.preventDefault();
      void setInspector(false);
      return;
    }
    if (!canvas.value?.contains(target) || (control && control !== row)) return;
    if (
      (e.metaKey || e.ctrlKey) &&
      !e.altKey &&
      e.key.toLowerCase() === 'c' &&
      store.selected.length
    ) {
      e.preventDefault();
      void copyFiles();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y' && store.selected.length === 1) {
      e.preventDefault();
      void quickLook(store.selected[0]);
      return;
    }
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      const material = store.state.materials.find((m) => m.id === row?.dataset.browserId);
      if (material && row) {
        e.preventDefault();
        const rect = row.getBoundingClientRect();
        void showContext({ clientX: rect.x + 20, clientY: rect.y + 20 }, material);
      }
      return;
    }
    if (
      ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      canvas.value?.contains(target) &&
      target.closest('[data-browser-id]')
    ) {
      e.preventDefault();
      void moveSelection(e);
      return;
    }
    if (['ArrowLeft', 'ArrowRight', ' '].includes(e.key) && target.matches('tr[data-folder-id]')) {
      const folder = browserRows.value.find((r) => r.id === target.dataset.folderId)?.folder;
      if (folder) {
        e.preventDefault();
        const expanded = expandedFolders.value.has(folder.id);
        if (
          e.key === ' ' ||
          (e.key === 'ArrowRight' && !expanded) ||
          (e.key === 'ArrowLeft' && expanded)
        )
          void toggleExpanded(folder);
      }
      return;
    }
    if (e.key === 'Enter' && target.matches('tr[data-folder-id]')) {
      const folder = browserRows.value.find((r) => r.id === target.dataset.folderId)?.folder;
      if (folder) {
        e.preventDefault();
        openFolder(folder);
      }
      return;
    }
    if (
      e.code === 'Space' &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      selectedMaterial.value &&
      (!row || row.dataset.browserId === selectedMaterial.value.id)
    ) {
      e.preventDefault();
      void showPreview(selectedMaterial.value.id);
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'a') {
      e.preventDefault();
      void selectAll(true);
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      void remove();
    }
  }
  onMounted(() => window.addEventListener('keydown', key));
  onUnmounted(() => window.removeEventListener('keydown', key));
}
