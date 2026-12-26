import { computed, nextTick, watch, type Ref } from 'vue';
import type { StudyTask } from '../../shared/model';
import { useLibrary } from '../stores/library';
import { useListSelection } from './useListSelection';

export function usePlanSelection(
  rows: Readonly<Ref<StudyTask[]>>,
  edit: (task: StudyTask) => void,
  restoredKey?: string,
) {
  const store = useLibrary();
  const keys = computed(() => rows.value.map((task) => task.id));
  const {
    selected,
    selectedSet,
    selectedKeys,
    cursor,
    anchor,
    contextMenu,
    clearSelection,
    select,
    showContext,
    retainSelection,
  } = useListSelection(keys);
  const selectedKey = computed(() =>
    selectedSet.value.has(cursor.value) ? cursor.value : (selected.value[0] ?? ''),
  );
  const selectedTask = computed(() =>
    selected.value.length === 1
      ? rows.value.find((task) => task.id === selectedKey.value)
      : undefined,
  );

  if (restoredKey && keys.value.includes(restoredKey)) select(restoredKey);
  watch(keys, retainSelection);

  async function deleteSelected() {
    contextMenu.value = undefined;
    const ids = [...selectedKeys.value];
    const guard = store.workspaceGuard();
    if (!ids.length || !guard || store.busy) return;
    if (
      !(await store.confirm(
        '删除所选计划？',
        `将删除 ${ids.length} 项计划；重复计划将删除整组。此操作可通过“撤销计划修改”恢复。`,
        '删除所选计划',
      ))
    )
      return;
    const result = await store.change(
      () => window.teachshelf.deleteTasks(ids, guard),
      '已删除所选计划',
    );
    if (result) clearSelection();
  }

  async function listKey(event: KeyboardEvent) {
    const target = event.target as HTMLElement;
    if (
      event.defaultPrevented ||
      target.closest('input,textarea,select,button,[contenteditable=true]')
    )
      return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      selected.value = [...keys.value];
      cursor.value = anchor.value = selected.value[0] ?? '';
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      await deleteSelected();
      return;
    }
    const id = target.closest<HTMLElement>('[data-plan-id]')?.dataset.planId;
    const task = rows.value.find((task) => task.id === id);
    if (!task) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      edit(task);
    } else if (event.key === ' ') {
      event.preventDefault();
      select(task.id, event, true);
    } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const box = target.getBoundingClientRect();
      showContext(task.id, box.x + 20, box.y + 20, event);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const at = rows.value.indexOf(task);
      const next =
        rows.value[
          Math.max(0, Math.min(rows.value.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))
        ];
      const list = event.currentTarget as HTMLElement;
      select(next.id, event);
      await nextTick();
      list.querySelector<HTMLElement>(`[data-plan-id="${CSS.escape(next.id)}"]`)?.focus();
    }
  }

  return {
    selectedIDs: selectedKeys,
    selectedSet,
    selectedKey,
    selectedTask,
    contextMenu,
    showContext,
    clearSelection,
    select,
    deleteSelected,
    listKey,
  };
}
