import { computed, nextTick, onMounted, onUnmounted, ref, watch, type Ref } from 'vue';
import type { Material } from '../../shared/model';
import { selectionRange } from '../../shared/workspace-ui';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';
import type { MaterialBrowser } from './useMaterialBrowser';

export function useMaterialSelection(
  {
    browserRows,
    browserMaterials,
    renderedRows,
    selectableIDs,
    scope,
    format,
    category,
  }: MaterialBrowser,
  canvas: Ref<HTMLElement | undefined>,
) {
  const store = useLibrary(),
    ui = useWorkspaceUI();
  const showInspector = ref(store.selected.length > 0);
  let active = true;
  const cursorID = ref(''),
    anchorID = ref('');
  let selectionPending = false;
  const selectedMaterial = computed(() =>
    store.selected.length === 1
      ? store.state.materials.find((m) => m.id === store.selected[0])
      : undefined,
  );
  const editingMaterials = ref(false);
  const allMaterialsSelected = computed(
    () =>
      selectableIDs.value.length > 0 &&
      selectableIDs.value.every((id) => store.selected.includes(id)),
  );
  const someMaterialsSelected = computed(
    () =>
      !allMaterialsSelected.value && selectableIDs.value.some((id) => store.selected.includes(id)),
  );
  const inspectorVisible = computed(() => showInspector.value && !editingMaterials.value);
  async function toggleEditing() {
    if (await store.requestLeave()) editingMaterials.value = !editingMaterials.value;
  }
  watch([() => store.workspaceID, scope], () => {
    editingMaterials.value = false;
    showInspector.value = false;
    cursorID.value = anchorID.value = '';
  });
  watch([format, category], () => {
    if (!store.selected.length) showInspector.value = false;
  });
  async function changeSelection(action: () => void) {
    if (selectionPending || store.busy) return false;
    selectionPending = true;
    try {
      if (!(await store.requestLeave())) return false;
      action();
      return true;
    } finally {
      selectionPending = false;
    }
  }
  async function select(e: MouseEvent, m: Material) {
    // A click held by the pointerdown leave guard resumes in prepareDrag.
    if (selectionPending) return;
    if (
      !editingMaterials.value &&
      !e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      store.selected.length === 1 &&
      store.selected[0] === m.id
    ) {
      cursorID.value = anchorID.value = m.id;
      showInspector.value = true;
      return;
    }
    await changeSelection(() => {
      if (e.shiftKey && anchorID.value) {
        store.selected = selectionRange(
          browserMaterials.value.map((v) => v.id),
          anchorID.value,
          m.id,
        );
      } else if (editingMaterials.value || e.ctrlKey || e.metaKey) {
        store.selected = store.selected.includes(m.id)
          ? store.selected.filter((id) => id !== m.id)
          : [...store.selected, m.id];
        anchorID.value = m.id;
      } else {
        store.selected = [m.id];
        anchorID.value = m.id;
      }
      cursorID.value = m.id;
      showInspector.value = true;
    });
  }
  async function toggle(id: string, event?: Event) {
    const input = event?.target instanceof HTMLInputElement ? event.target : undefined;
    if (input) input.checked = store.selected.includes(id);
    await changeSelection(() => {
      store.selected = store.selected.includes(id)
        ? store.selected.filter((v) => v !== id)
        : [...store.selected, id];
      cursorID.value = anchorID.value = id;
    });
    if (input) input.checked = store.selected.includes(id);
  }
  async function selectAll(always = false, event?: Event) {
    const input = event?.target instanceof HTMLInputElement ? event.target : undefined;
    const allChecked = () =>
      selectableIDs.value.length > 0 &&
      selectableIDs.value.every((id) => store.selected.includes(id));
    if (input) input.checked = allChecked();
    await changeSelection(() => {
      store.selected =
        !always && selectableIDs.value.every((id) => store.selected.includes(id))
          ? []
          : [...selectableIDs.value];
    });
    if (input) input.checked = allChecked();
  }
  async function clearSelected() {
    await changeSelection(() => {
      store.selected = [];
      cursorID.value = anchorID.value = '';
    });
  }
  async function setInspector(visible: boolean) {
    if (visible) {
      showInspector.value = true;
      return;
    }
    const restoreFocus = document.activeElement?.closest('.material-inspector-drawer');
    if (!(await store.requestLeave())) return;
    showInspector.value = false;
    if (restoreFocus) {
      const selected = canvas.value?.querySelector<HTMLElement>(
        '[data-browser-id][aria-selected="true"]',
      );
      const toggle = canvas.value
        ?.closest('.library-workspace')
        ?.querySelector<HTMLElement>('.library-command-bar [aria-label="资料信息"]');
      (selected ?? toggle)?.focus({ preventScroll: true });
    }
  }
  let dragPreparation = 0;
  let approvedDrag: { id: string; workspace: string; selection: string } | undefined;
  let pendingDragGesture:
    | { pointerID: number; x: number; y: number; moved: boolean; released: boolean; click: boolean }
    | undefined;
  function moveDragPreparation(event: PointerEvent) {
    const gesture = pendingDragGesture;
    if (
      gesture &&
      !gesture.released &&
      gesture.pointerID === event.pointerId &&
      Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 5
    )
      gesture.moved = true;
  }
  function releaseDragPreparation(event?: Event) {
    const gesture = pendingDragGesture;
    if (gesture) {
      if (!event || event.type === 'blur' || event.type === 'pointercancel') {
        gesture.released = true;
        gesture.click = false;
      } else if (
        event instanceof PointerEvent &&
        event.pointerId === gesture.pointerID &&
        !gesture.released
      ) {
        gesture.released = true;
        gesture.click =
          event.button === 0 &&
          !gesture.moved &&
          Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) <= 5;
      }
    }
    dragPreparation++;
    approvedDrag = undefined;
  }
  async function prepareDrag(event: PointerEvent, material: Material) {
    const target = event.target as HTMLElement;
    if (
      selectionPending ||
      event.button !== 0 ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      store.selected.includes(material.id) ||
      (target.closest('input,button,a') && target.closest('input,button,a') !== event.currentTarget)
    )
      return;
    const token = ++dragPreparation,
      workspace = ui.identity,
      selection = JSON.stringify(store.selected),
      route = store.route,
      folder = store.folderID;
    const gesture = {
      pointerID: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
      released: false,
      click: false,
    };
    pendingDragGesture = gesture;
    approvedDrag = undefined;
    selectionPending = true;
    let resumeClick = false;
    try {
      const approved = await store.requestLeave();
      if (
        approved &&
        active &&
        workspace === ui.identity &&
        route === store.route &&
        folder === store.folderID &&
        selection === JSON.stringify(store.selected) &&
        browserMaterials.value.some((item) => item.id === material.id)
      ) {
        if (token === dragPreparation) approvedDrag = { id: material.id, workspace, selection };
        // The confirmation overlay can receive pointerup instead of the source
        // row, so its click never arrives. Resume only the original short gesture;
        // later confirmation-button pointerups cannot turn a drag into a click.
        resumeClick = gesture.click;
      }
    } finally {
      if (pendingDragGesture === gesture) pendingDragGesture = undefined;
      selectionPending = false;
    }
    if (resumeClick) await select(event, material);
  }
  async function moveSelection(event: KeyboardEvent) {
    const rows = renderedRows.value;
    if (!rows.length || selectionPending) return;
    const focused = (event.target as HTMLElement).closest<HTMLElement>('[data-browser-id]')?.dataset
      .browserId;
    let index = rows.findIndex(
      (row) => row.id === (focused || cursorID.value || store.selected.at(-1)),
    );
    const previous = rows[index]?.id;
    if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = rows.length - 1;
    else
      index =
        index < 0
          ? event.key === 'ArrowUp'
            ? rows.length - 1
            : 0
          : Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
    const target = rows[index];
    const changed = await changeSelection(() => {
      if (!event.shiftKey || !anchorID.value)
        anchorID.value = event.shiftKey ? (previous ?? target.id) : target.id;
      cursorID.value = target.id;
      const range = event.shiftKey
        ? selectionRange(
            rows.map((row) => row.id),
            anchorID.value,
            target.id,
          )
        : [target.id];
      store.selected = [
        ...new Set(rows.filter((row) => range.includes(row.id)).flatMap((row) => row.materialIDs)),
      ];
      showInspector.value = true;
    });
    if (!changed) return;
    await nextTick();
    const element = canvas.value?.querySelector<HTMLElement>(
      '[data-browser-id="' + CSS.escape(target.id) + '"]',
    );
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: 'nearest' });
  }
  watch(
    () => browserRows.value.map((row) => row.id),
    (ids) => {
      if (!ids.includes(cursorID.value)) cursorID.value = '';
      if (!ids.includes(anchorID.value)) anchorID.value = '';
    },
  );
  const selectedIDs = computed(() => new Set(store.selected));
  const folderContents = computed(() => {
    const folders = new Map(store.state.materialFolders.map((f) => [f.id, f])),
      contents = new Map<string, string[]>();
    for (const material of store.state.materials) {
      let id = material.folderID;
      const seen = new Set<string>();
      while (id && !seen.has(id)) {
        seen.add(id);
        const values = contents.get(id) ?? [];
        values.push(material.id);
        contents.set(id, values);
        id = folders.get(id)?.parentID;
      }
    }
    return contents;
  });
  function folderMaterials(folderID: string) {
    return (
      browserRows.value.find((row) => row.id === folderID)?.materialIDs ??
      folderContents.value.get(folderID) ??
      []
    );
  }
  function folderSelected(folderID: string) {
    const ids = folderMaterials(folderID);
    return !!ids.length && ids.every((id) => selectedIDs.value.has(id));
  }
  function folderPartial(folderID: string) {
    const ids = folderMaterials(folderID);
    return !folderSelected(folderID) && ids.some((id) => selectedIDs.value.has(id));
  }
  async function toggleFolderFromCard(folderID: string) {
    const selected = folderSelected(folderID),
      ids = folderMaterials(folderID);
    await changeSelection(() => {
      store.selected = selected
        ? store.selected.filter((id) => !ids.includes(id))
        : [...new Set([...store.selected, ...ids])];
    });
  }
  async function toggleFolder(folderID: string, event: Event) {
    const input = event.target as HTMLInputElement,
      selected = input.checked,
      ids = folderMaterials(folderID);
    await changeSelection(() => {
      store.selected = selected
        ? [...new Set([...store.selected, ...ids])]
        : store.selected.filter((id) => !ids.includes(id));
    });
    input.checked = folderSelected(folderID);
  }
  function drag(e: DragEvent, m: Material) {
    if (selectionPending) {
      e.preventDefault();
      return;
    }
    if (!store.selected.includes(m.id)) {
      if (
        approvedDrag?.id !== m.id ||
        approvedDrag.workspace !== ui.identity ||
        approvedDrag.selection !== JSON.stringify(store.selected)
      ) {
        e.preventDefault();
        return;
      }
      // Change selection only after Chromium starts its drag: adding the selection
      // bar on pointerdown would move the source row out from under the pointer.
      store.selected = [m.id];
      cursorID.value = anchorID.value = m.id;
      showInspector.value = true;
    }
    approvedDrag = undefined;
    e.dataTransfer?.setData('application/x-teachshelf-ids', JSON.stringify(store.selected));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove';
  }
  async function selectForContext(material: Material) {
    if (!store.selected.includes(material.id))
      await changeSelection(() => {
        store.selected = [material.id];
        cursorID.value = anchorID.value = material.id;
      });
    return store.selected.includes(material.id);
  }
  onMounted(() => {
    window.addEventListener('pointermove', moveDragPreparation);
    window.addEventListener('pointerup', releaseDragPreparation);
    window.addEventListener('pointercancel', releaseDragPreparation);
    window.addEventListener('blur', releaseDragPreparation);
  });
  onUnmounted(() => {
    active = false;
    releaseDragPreparation();
    window.removeEventListener('pointermove', moveDragPreparation);
    window.removeEventListener('pointerup', releaseDragPreparation);
    window.removeEventListener('pointercancel', releaseDragPreparation);
    window.removeEventListener('blur', releaseDragPreparation);
  });
  return {
    selectedMaterial,
    editingMaterials,
    showInspector,
    inspectorVisible,
    setInspector,
    toggleEditing,
    select,
    selectAll,
    toggle,
    clearSelected,
    allMaterialsSelected,
    someMaterialsSelected,
    folderMaterials,
    folderSelected,
    folderPartial,
    toggleFolder,
    toggleFolderFromCard,
    selectForContext,
    moveSelection,
    prepareDrag,
    drag,
  };
}

export type MaterialSelection = ReturnType<typeof useMaterialSelection>;
