import { computed, ref, type Ref } from 'vue';
import { selectionRange } from '../../shared/workspace-ui.ts';

type Modifiers = Partial<Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>>;

/** Keep the range anchor separate from the moving keyboard cursor. */
export function useListSelection(keys: Readonly<Ref<string[]>>) {
  const selected = ref<string[]>([]);
  const anchor = ref('');
  const cursor = ref('');
  const contextMenu = ref<{ x: number; y: number }>();
  const selectedSet = computed(() => new Set(selected.value));
  const selectedKeys = computed(() => keys.value.filter((id) => selectedSet.value.has(id)));

  function clearSelection() {
    selected.value = [];
    anchor.value = cursor.value = '';
    contextMenu.value = undefined;
  }

  function select(key: string, event: Modifiers = {}, toggle = false) {
    contextMenu.value = undefined;
    if (event.shiftKey && anchor.value && keys.value.includes(anchor.value)) {
      selected.value = selectionRange(keys.value, anchor.value, key);
    } else {
      if (toggle || event.metaKey || event.ctrlKey) {
        selected.value = selectedSet.value.has(key)
          ? selected.value.filter((id) => id !== key)
          : [...selected.value, key];
      } else selected.value = [key];
      anchor.value = key;
    }
    cursor.value = key;
  }

  function showContext(key: string, x: number, y: number, event?: Modifiers) {
    if (!selectedSet.value.has(key)) select(key, event);
    contextMenu.value = { x, y };
  }

  // A folder refresh temporarily empties the list. Reconcile only once the new listing arrives.
  function retainSelection() {
    const visible = new Set(keys.value);
    selected.value = selected.value.filter((id) => visible.has(id));
    if (!visible.has(cursor.value)) cursor.value = selected.value[0] ?? '';
    if (!visible.has(anchor.value)) anchor.value = cursor.value;
    contextMenu.value = undefined;
  }

  return {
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
  };
}
