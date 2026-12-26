import { computed, nextTick, ref, type Ref } from 'vue';
import type { HomeworkEntry } from '../../shared/api';
import { useListSelection } from './useListSelection';

export function useHomeworkSelection(
  entries: Readonly<Ref<HomeworkEntry[]>>,
  actions: {
    blocked: () => boolean;
    editing: () => boolean;
    goUp: () => Promise<void> | undefined;
    openItems: () => Promise<void>;
  },
) {
  const grid = ref<HTMLElement>();
  const paths = computed(() => entries.value.map((entry) => entry.relativePath));
  const selection = useListSelection(paths);
  const { selected, selectedSet, anchor, cursor, contextMenu, clearSelection } = selection;
  const chosen = computed(() =>
    entries.value.filter((entry) => selectedSet.value.has(entry.relativePath)),
  );

  function select(entry: HomeworkEntry, event: MouseEvent) {
    if (!actions.blocked()) selection.select(entry.relativePath, event);
  }

  function showContext(event: MouseEvent, entry: HomeworkEntry) {
    if (!actions.blocked()) selection.showContext(entry.relativePath, event.clientX, event.clientY);
  }

  async function key(event: KeyboardEvent) {
    if (event.defaultPrevented || actions.editing() || contextMenu.value || actions.blocked())
      return;
    const target = event.target as HTMLElement;
    if (target.closest('input,textarea,select,[contenteditable="true"],[role="menu"]')) return;
    if ((event.metaKey || event.ctrlKey) && event.key === 'ArrowUp') {
      event.preventDefault();
      await actions.goUp();
      return;
    }
    if (!target.closest('.homework-row') && target !== grid.value) return;
    if (target.closest('.homework-actions')) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      selected.value = [...paths.value];
    } else if (event.key === 'Escape') {
      event.preventDefault();
      clearSelection();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      await actions.openItems();
    } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const entry =
        entries.value.find((item) => item.relativePath === cursor.value) ?? chosen.value[0];
      if (entry) {
        const rect = target.getBoundingClientRect();
        selection.showContext(entry.relativePath, rect.left + 20, rect.bottom);
      }
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const items = paths.value;
      if (!items.length) return;
      const previous = items.indexOf(cursor.value);
      const index =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : Math.max(
                0,
                Math.min(items.length - 1, previous + (event.key === 'ArrowDown' ? 1 : -1)),
              );
      if (!anchor.value) anchor.value = items[previous] ?? items[index];
      selection.select(items[index], { shiftKey: event.shiftKey });
      await nextTick();
      const row = grid.value?.querySelectorAll<HTMLElement>('.homework-row')[index];
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: 'nearest' });
    }
  }

  return {
    grid,
    selected,
    selectedSet,
    chosen,
    contextMenu,
    select,
    showContext,
    key,
    clearSelection,
    retainSelection: selection.retainSelection,
    selectPath: selection.select,
  };
}
