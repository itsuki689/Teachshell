<script setup lang="ts">
const api = window.teachshelf;
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  ChevronRight,
  Copy,
  Download,
  Folder,
  FolderPlus,
  PanelRight,
  Globe,
  Grid2X2,
  List,
  MoreHorizontal,
  MoveRight,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-vue-next';
import { dateMs } from '../../shared/model';
import { compareMaterials, compareNames } from '../../shared/ordering';
import type { Course, Material, MaterialFolder } from '../../shared/model';
import AppSymbol from '../components/AppSymbol.vue';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';
import { storeToRefs } from 'pinia';
import { materialSearchMatches, selectionRange } from '../../shared/workspace-ui';
import FolderEditor from '../components/FolderEditor.vue';
import MaterialInspector from '../components/MaterialInspector.vue';
import PreviewDialog from '../components/PreviewDialog.vue';
import MaterialThumbnail from '../components/MaterialThumbnail.vue';
import MaterialActions from '../components/MaterialActions.vue';
import type { MaterialAction } from '../components/MaterialActions.vue';
import Modal from '../components/Modal.vue';
const emit = defineEmits<{ import: []; editCourse: [course?: Course]; website: [] }>(),
  store = useLibrary();
const ui = useWorkspaceUI();
const { libraryLayout: layout } = storeToRefs(ui);
const canvas = ref<HTMLElement>();
const cursorID = ref(''),
  anchorID = ref('');
let selectionPending = false;
const query = ref(''),
  category = ref(''),
  format = ref(''),
  sort = ref<string>(store.course?.materialSort ?? 'time'),
  showInspector = ref(true),
  dropActive = ref(false),
  folderEditor = ref<MaterialFolder | null | undefined>(undefined),
  moving = ref(false),
  moveCourseID = ref(''),
  moveFolderID = ref(''),
  preview = ref<{ id: string; url: string; mime: string; name: string } | null>(null);
let active = true,
  previewSequence = 0,
  pendingPreview: string | undefined;
watch(
  () => store.selected.join(','),
  () => {
    previewSequence++;
    pendingPreview = undefined;
  },
  { flush: 'sync' },
);
const isScoped = computed(() => !!store.courseID || store.route === 'unassigned');
const currentFolder = computed(() =>
  store.state.materialFolders.find((f) => f.id === store.folderID),
);
const breadcrumbs = computed(() => {
  const result: MaterialFolder[] = [];
  let id = store.folderID;
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const f = store.state.materialFolders.find((v) => v.id === id);
    if (!f) break;
    result.unshift(f);
    id = f.parentID;
  }
  return result;
});
const categories = computed(() => [...new Set(store.state.materials.map((m) => m.category))]);
const formats = computed(() =>
  [...new Set(store.state.materials.map((m) => extension(m.originalName)))].sort(),
);
const visible = computed(() => {
  let items = store.state.materials.filter((m) => {
    if (
      isScoped.value &&
      (m.courseID !== store.courseID ||
        (!query.value && !category.value && !format.value && m.folderID !== store.folderID))
    )
      return false;
    if (store.route === 'favorites' && !m.isFavorite) return false;
    if (store.route === 'recent' && !m.lastOpenedAt) return false;
    const course = store.state.courses.find((c) => c.id === m.courseID);
    if (ui.semester && course?.semester !== ui.semester) return false;
    return (
      materialSearchMatches(query.value, [
        m.title,
        m.originalName,
        m.tags,
        m.notes,
        course?.name ?? '未分类',
      ]) &&
      (!category.value || m.category === category.value) &&
      (!format.value || extension(m.originalName) === format.value)
    );
  });
  const mode = store.route === 'recent' ? 'recent' : sort.value;
  return items.sort((a, b) => compareMaterials(a, b, mode));
});
watch(sort, async (value) => {
  const id = store.courseID;
  if (id && ['name', 'time', 'custom'].includes(value))
    await store.change(
      () => api.updateCourse(id, { materialSort: value as 'name' | 'time' | 'custom' }),
      '课程排序已保存',
    );
});
const folders = computed(() =>
  !isScoped.value ||
  query.value ||
  category.value ||
  format.value ||
  (ui.semester && store.course?.semester !== ui.semester)
    ? []
    : store.state.materialFolders
        .filter((f) => f.courseID === store.courseID && f.parentID === store.folderID)
        .sort((a, b) => compareNames(a.name, b.name) || a.id.localeCompare(b.id)),
);
const selectedMaterial = computed(() =>
  store.selected.length === 1
    ? store.state.materials.find((m) => m.id === store.selected[0])
    : undefined,
);
const moveFolders = computed(() =>
  store.state.materialFolders.filter(
    (f) => f.courseID === (moveCourseID.value || undefined) && !f.isMissing,
  ),
);
const hasFilters = computed(() => query.value || category.value || format.value);
function extension(name: string) {
  return name.includes('.') ? name.split('.').at(-1)!.toUpperCase() : '文件';
}
function size(n: number) {
  return n < 1024
    ? n + ' B'
    : n < 1024 * 1024
      ? (n / 1024).toFixed(1) + ' KB'
      : (n / 1048576).toFixed(1) + ' MB';
}
function date(value: number | string) {
  return new Date(dateMs(value)).toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}
type BrowserRow = {
  id: string;
  folder?: MaterialFolder;
  material?: Material;
  ancestors: MaterialFolder[];
};
const expandedFolders = ref(new Set<string>());
const browserRows = computed<BrowserRow[]>(() => {
  const rows: BrowserRow[] = [];
  const childFolders = new Map<string, MaterialFolder[]>();
  const childMaterials = new Map<string, Material[]>();
  if (layout.value === 'list' && !hasFilters.value) {
    for (const folder of store.state.materialFolders) {
      if (folder.courseID !== store.courseID || !folder.parentID) continue;
      const children = childFolders.get(folder.parentID) ?? [];
      children.push(folder);
      childFolders.set(folder.parentID, children);
    }
    for (const material of store.state.materials) {
      if (material.courseID !== store.courseID || !material.folderID) continue;
      const children = childMaterials.get(material.folderID) ?? [];
      children.push(material);
      childMaterials.set(material.folderID, children);
    }
  }
  const seen = new Set<string>();
  function append(folder: MaterialFolder, ancestors: MaterialFolder[]) {
    if (seen.has(folder.id)) return;
    seen.add(folder.id);
    rows.push({ id: folder.id, folder, ancestors });
    if (layout.value !== 'list' || !expandedFolders.value.has(folder.id)) return;
    const path = [...ancestors, folder];
    const folders = childFolders.get(folder.id) ?? [];
    folders.sort((a, b) => compareNames(a.name, b.name) || a.id.localeCompare(b.id));
    for (const child of folders) append(child, path);
    const materials = childMaterials.get(folder.id) ?? [];
    materials.sort((a, b) => compareMaterials(a, b, sort.value));
    for (const material of materials) rows.push({ id: material.id, material, ancestors: path });
  }
  for (const folder of folders.value) append(folder, []);
  for (const material of visible.value) rows.push({ id: material.id, material, ancestors: [] });
  return rows;
});
const browserMaterials = computed(() =>
  browserRows.value.flatMap((row) => (row.material ? [row.material] : [])),
);
const materialCount = computed(() => {
  if (hasFilters.value || !isScoped.value) return visible.value.length;
  if (ui.semester && store.course?.semester !== ui.semester) return 0;
  return store.folderID
    ? folderMaterials(store.folderID).length
    : store.state.materials.filter((material) => material.courseID === store.courseID).length;
});
function toggleExpanded(folder: MaterialFolder) {
  const next = new Set(expandedFolders.value);
  if (next.has(folder.id)) next.delete(folder.id);
  else next.add(folder.id);
  expandedFolders.value = next;
}
watch(
  () => store.workspaceID,
  () => {
    expandedFolders.value = new Set();
  },
);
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
    !e.shiftKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    store.selected.length === 1 &&
    store.selected[0] === m.id
  ) {
    cursorID.value = anchorID.value = m.id;
    return;
  }
  await changeSelection(() => {
    if (e.shiftKey && anchorID.value) {
      store.selected = selectionRange(
        browserMaterials.value.map((v) => v.id),
        anchorID.value,
        m.id,
      );
    } else if (e.ctrlKey || e.metaKey) {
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
    browserMaterials.value.length > 0 &&
    browserMaterials.value.every((m) => store.selected.includes(m.id));
  if (input) input.checked = allChecked();
  await changeSelection(() => {
    store.selected =
      !always && browserMaterials.value.every((m) => store.selected.includes(m.id))
        ? []
        : browserMaterials.value.map((m) => m.id);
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
  if (visible || (await store.requestLeave())) showInspector.value = visible;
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
  const rows = browserRows.value;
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
    store.selected = browserMaterials.value
      .filter((material) => range.includes(material.id))
      .map((material) => material.id);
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
function openFolder(f?: MaterialFolder) {
  void store.navigate(store.route, f?.id);
}
function beginMove() {
  moveCourseID.value = store.courseID ?? '';
  moveFolderID.value = '';
  moving.value = true;
}
async function move() {
  const result = await store.change(
    () =>
      api.moveMaterials(
        [...store.selected],
        moveCourseID.value || undefined,
        moveFolderID.value || undefined,
      ),
    '资料已移动',
  );
  if (result) {
    moving.value = false;
    store.selected = [];
  }
}
async function remove() {
  if (
    !store.selected.length ||
    !(await store.confirm(
      `移除 ${store.selected.length} 份资料记录？`,
      '只移除资料库记录和计划关联，实际文件会保留。',
      '移除记录',
    ))
  )
    return;
  await store.change(
    () => api.removeMaterials([...store.selected]),
    '资料记录已移除，实际文件已保留',
  );
}
const contextMenu = ref<{ x: number; y: number }>();
const copyingFiles = ref(false);
function workspaceGuard() {
  return { root: store.snapshot!.root, revision: store.snapshot!.revision };
}
async function copyFiles() {
  if (copyingFiles.value || !store.selected.length) return;
  copyingFiles.value = true;
  try {
    await store.read(
      () => api.copyMaterialFiles([...store.selected], workspaceGuard()),
      '文件已复制，可粘贴到系统文件管理器',
    );
  } finally {
    copyingFiles.value = false;
  }
}
async function exportZip() {
  const ids = [...store.selected];
  if (!ids.length) return;
  const result = await store.run(
    () => api.exportMaterialZip(ids, workspaceGuard()),
    '导出操作已结束',
  );
  if (result) store.status = `已导出 ${result.exported} 份资料到 ${result.destination}`;
  else if (result === null) store.status = '已取消导出';
}
async function showContext(event: MouseEvent, material: Material) {
  if (store.busy) return;
  if (!store.selected.includes(material.id))
    await changeSelection(() => {
      store.selected = [material.id];
      cursorID.value = anchorID.value = material.id;
    });
  if (store.selected.includes(material.id))
    contextMenu.value = { x: event.clientX, y: event.clientY };
}
async function materialAction(action: MaterialAction) {
  contextMenu.value = undefined;
  const id = store.selected[0];
  if (!id) return;
  if (action === 'copy') await copyFiles();
  else if (action === 'zip') await exportZip();
  else if (action === 'move') beginMove();
  else if (action === 'remove') await remove();
  else if (action === 'preview') await showPreview(id);
  else if (action === 'open') await store.run(() => api.openMaterial(id), '已打开资料');
  else if (action === 'quickLook') await quickLook(id);
  else if (action === 'reveal')
    await store.read(() => api.revealMaterial(id), '已在文件管理器显示');
}
watch(
  () => [store.workspaceID, store.folderID, store.selected.join(',')],
  () => {
    contextMenu.value = undefined;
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
  return folderContents.value.get(folderID) ?? [];
}
function folderSelected(folderID: string) {
  const ids = folderMaterials(folderID);
  return !!ids.length && ids.every((id) => selectedIDs.value.has(id));
}
function folderPartial(folderID: string) {
  const ids = folderMaterials(folderID);
  return !folderSelected(folderID) && ids.some((id) => selectedIDs.value.has(id));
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
async function exportCopies() {
  const ids = [...store.selected];
  if (!ids.length) return;
  const result = await store.run(() => api.exportMaterials(ids), '导出操作已结束');
  if (result) store.status = `已导出 ${result.exported} 份副本到 ${result.destination}`;
  else if (result === null) store.status = '已取消导出';
}
async function quickLook(id: string) {
  const snapshot = store.snapshot;
  if (!snapshot) return;
  const shown = await store.read(
    () => api.quickLookMaterial(id, { root: snapshot.root, revision: snapshot.revision }),
    '快速查看已打开',
  );
  if (shown === false) await showPreview(id);
}
async function showPreview(id: string) {
  if (pendingPreview === id) return;
  const request = ++previewSequence,
    workspace = store.workspaceID;
  const current = () => active && request === previewSequence && workspace === store.workspaceID;
  pendingPreview = id;
  try {
    const result = await store.read(() => api.previewMaterial(id), '预览已打开', current);
    if (result) preview.value = { id, ...result };
  } finally {
    if (current()) pendingPreview = undefined;
  }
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
async function drop(e: DragEvent, folderID = store.folderID) {
  e.preventDefault();
  e.stopPropagation();
  dropActive.value = false;
  const raw = e.dataTransfer?.getData('application/x-teachshelf-ids');
  if (raw) {
    try {
      const ids: unknown = JSON.parse(raw);
      if (Array.isArray(ids) && ids.every((v) => typeof v === 'string'))
        await store.change(() => api.moveMaterials(ids, store.courseID, folderID), '资料已移动');
    } catch {
      store.error = '无法读取拖拽的资料';
    }
    return;
  }
  if (e.dataTransfer?.files.length) {
    const files = Array.from(e.dataTransfer.files);
    const r = await store.run(() =>
      api.importDropped(files, {
        courseID: store.courseID,
        folderID,
        copy: true,
        category: '课件',
      }),
    );
    if (r) {
      await store.refresh();
      store.status = `已导入 ${r.imported} 份，跳过 ${r.skipped} 份`;
      if (r.errors.length) store.error = r.errors.join('\n');
    }
  }
}
function leaveDrop(e: DragEvent) {
  if (
    !(e.relatedTarget instanceof Node) ||
    (e.currentTarget instanceof HTMLElement && !e.currentTarget.contains(e.relatedTarget))
  )
    dropActive.value = false;
}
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
    !canvas.value?.contains(target) ||
    (control && control !== row) ||
    document.querySelector('[role="dialog"]')
  )
    return;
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
      void showContext({ clientX: rect.x + 20, clientY: rect.y + 20 } as MouseEvent, material);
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
        toggleExpanded(folder);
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
onMounted(() => {
  window.addEventListener('keydown', key);
  window.addEventListener('pointermove', moveDragPreparation);
  window.addEventListener('pointerup', releaseDragPreparation);
  window.addEventListener('pointercancel', releaseDragPreparation);
  window.addEventListener('blur', releaseDragPreparation);
});
onUnmounted(() => {
  active = false;
  previewSequence++;
  releaseDragPreparation();
  window.removeEventListener('keydown', key);
  window.removeEventListener('pointermove', moveDragPreparation);
  window.removeEventListener('pointerup', releaseDragPreparation);
  window.removeEventListener('pointercancel', releaseDragPreparation);
  window.removeEventListener('blur', releaseDragPreparation);
});
</script>
<template>
  <section
    class="workspace library-workspace"
    :class="{ 'drop-active': dropActive }"
    @dragover.prevent="dropActive = true"
    @dragleave="leaveDrop"
    @drop="drop($event)"
  >
    <header class="workspace-header library-heading">
      <div class="heading-block">
        <div class="heading-line">
          <h1>{{ store.title }}</h1>
          <button
            v-if="store.course"
            class="icon-button course-options"
            aria-label="编辑当前课程"
            title="编辑当前课程"
            @click="emit('editCourse', store.course)"
          >
            <MoreHorizontal :size="18" />
          </button>
          <span class="subtle-count">{{ materialCount }} 份</span>
        </div>
        <p>
          {{
            store.course
              ? [
                  store.course.semester,
                  store.course.teacher,
                  store.course.isArchived ? '已归档' : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : '课件、教材与灵感，井然有序。'
          }}
        </p>
      </div>
    </header>
    <div class="library-command-bar">
      <strong class="library-section-title">{{ store.course ? '课程资料' : '资料' }}</strong>
      <div class="filter-bar">
        <label class="search-field">
          <Search :size="16" /><input
            v-model="query"
            aria-label="搜索资料"
            placeholder="搜索资料"
            title="搜索名称、课程、标签和备注"
          /><button v-if="query" class="icon-button" aria-label="清除搜索" @click="query = ''">
            <X :size="13" />
          </button>
        </label>
        <select v-choice v-model="format" aria-label="格式筛选">
          <option value="">全部格式</option>
          <option v-for="f in formats" :key="f">{{ f }}</option>
        </select>
        <select v-choice v-model="category" aria-label="类别筛选">
          <option value="">全部类别</option>
          <option v-for="c in categories" :key="c">{{ c }}</option>
        </select>
        <select v-choice v-model="sort" aria-label="排序">
          <option value="time">最近添加</option>
          <option value="name">名称</option>
          <option value="recent">最近打开</option>
          <option value="size">文件大小</option>
          <option value="custom">旧版自定义顺序</option>
        </select>
      </div>
      <div class="toolbar-controls">
        <button
          v-if="store.course"
          class="icon-button"
          aria-label="教学网站"
          title="教学网站"
          @click="emit('website')"
        >
          <Globe :size="18" />
        </button>
        <button
          v-if="isScoped"
          class="icon-button"
          aria-label="新建文件夹"
          title="新建文件夹"
          @click="folderEditor = null"
        >
          <FolderPlus :size="18" />
        </button>
        <button class="icon-button" aria-label="导入资料" title="导入资料" @click="emit('import')">
          <AppSymbol name="import" :size="18" />
        </button>
        <div class="segmented library-view-switch" role="group" aria-label="资料视图">
          <button
            :class="{ active: layout === 'list' }"
            :aria-pressed="layout === 'list'"
            aria-label="列表视图"
            title="列表视图"
            @click="layout = 'list'"
          >
            <List :size="18" />
          </button>
          <button
            :class="{ active: layout === 'grid' }"
            :aria-pressed="layout === 'grid'"
            aria-label="封面视图"
            title="封面视图"
            @click="layout = 'grid'"
          >
            <Grid2X2 :size="18" />
          </button>
        </div>
        <button
          class="icon-button"
          :class="{ active: showInspector && selectedMaterial }"
          aria-label="资料信息"
          title="资料信息"
          :disabled="!selectedMaterial"
          @click="setInspector(!showInspector)"
        >
          <PanelRight :size="18" />
        </button>
      </div>
    </div>
    <div v-if="isScoped && currentFolder" class="breadcrumb-bar">
      <button class="text-button" @click="openFolder()"><Folder :size="15" />资料</button>
      <template v-for="f in breadcrumbs" :key="f.id">
        <ChevronRight :size="13" /><button class="text-button" @click="openFolder(f)">
          {{ f.name }}
        </button>
      </template>
      <span class="spacer" /><button class="text-button" @click="folderEditor = currentFolder">
        编辑文件夹
      </button>
    </div>
    <MaterialActions
      v-if="contextMenu"
      v-bind="contextMenu"
      :count="store.selected.length"
      @close="contextMenu = undefined"
      @action="materialAction"
    />
    <div v-if="store.selected.length" class="selection-bar">
      <span>已选择 {{ store.selected.length }} 份</span
      ><button @click="beginMove"><MoveRight :size="14" />移动到…</button
      ><button :disabled="copyingFiles || !!store.busy" @click="copyFiles">
        <Copy :size="14" />复制文件</button
      ><button :disabled="!!store.busy" @click="exportZip">
        <Download :size="14" />导出为 ZIP…</button
      ><button :disabled="!!store.busy" @click="exportCopies">
        <Download :size="14" />导出副本…</button
      ><button @click="remove"><Trash2 :size="14" />移除记录</button><span class="spacer" /><button
        class="text-button"
        @click="clearSelected"
      >
        取消选择
      </button>
    </div>
    <div class="library-body">
      <div ref="canvas" class="material-canvas">
        <div v-if="!visible.length && !folders.length" class="empty-state">
          <Search v-if="hasFilters" :size="43" /><Folder v-else :size="43" />
          <h2>{{ hasFilters ? '没有匹配的资料' : '这里还没有资料' }}</h2>
          <p>
            {{
              hasFilters ? '尝试其他关键词，或清除类别与格式筛选。' : '导入资料，或将文件拖到这里。'
            }}
          </p>
          <button
            v-if="hasFilters"
            @click="
              query = '';
              category = '';
              format = '';
            "
          >
            清除筛选</button
          ><button v-else class="primary" @click="emit('import')">
            <AppSymbol name="import" :size="15" />导入资料
          </button>
        </div>
        <template v-else
          ><table v-if="layout === 'list'" class="materials-table" aria-label="资料列表">
            <thead>
              <tr>
                <th class="check-cell">
                  <input
                    type="checkbox"
                    aria-label="选择全部资料"
                    :checked="
                      browserMaterials.length > 0 &&
                      browserMaterials.every((m) => store.selected.includes(m.id))
                    "
                    @change="selectAll(false, $event)"
                  />
                </th>
                <th>名称</th>
                <th>类别</th>
                <th>大小</th>
                <th>添加日期</th>
                <th class="star-cell">收藏</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="row in browserRows" :key="row.id">
                <tr
                  v-if="row.folder"
                  class="folder-row"
                  :class="{ expanded: expandedFolders.has(row.id) }"
                  :data-browser-id="row.id"
                  :data-folder-id="row.id"
                  :aria-expanded="expandedFolders.has(row.id)"
                  :style="{ '--row-depth': row.ancestors.length }"
                  tabindex="0"
                  @click="toggleExpanded(row.folder)"
                  @dblclick="openFolder(row.folder)"
                  @dragover.prevent
                  @drop="drop($event, row.id)"
                >
                  <td class="check-cell" @click.stop @dblclick.stop>
                    <input
                      type="checkbox"
                      :aria-label="'选择文件夹内资料 ' + row.folder.name"
                      :checked="folderSelected(row.id)"
                      :indeterminate="folderPartial(row.id)"
                      :disabled="!folderMaterials(row.id).length"
                      @change="toggleFolder(row.id, $event)"
                    />
                  </td>
                  <td class="tree-name-cell">
                    <span
                      v-for="(ancestor, index) in row.ancestors"
                      :key="ancestor.id"
                      class="folder-guide"
                      aria-hidden="true"
                      :style="{
                        left: 8 + index * 22 + 'px',
                        background: ancestor.colorHex || store.course?.colorHex || 'var(--accent)',
                      }"
                    />
                    <div class="folder-name">
                      <button
                        class="folder-disclosure icon-button"
                        :aria-label="
                          (expandedFolders.has(row.id) ? '收起' : '展开') +
                          '文件夹 ' +
                          row.folder.name
                        "
                        :aria-expanded="expandedFolders.has(row.id)"
                        @click.stop="toggleExpanded(row.folder)"
                        @dblclick.stop
                      >
                        <ChevronRight
                          :size="14"
                          :class="{ rotated: expandedFolders.has(row.id) }"
                        />
                      </button>
                      <button
                        class="folder-open"
                        :title="'进入文件夹 ' + row.folder.name"
                        @click.stop="openFolder(row.folder)"
                      >
                        <Folder
                          :size="20"
                          :fill="expandedFolders.has(row.id) ? 'currentColor' : 'none'"
                          :style="{
                            color: row.folder.colorHex || store.course?.colorHex || 'var(--accent)',
                          }"
                        />
                        <span
                          ><strong>{{ row.folder.name }}</strong
                          ><small :class="{ 'folder-missing': row.folder.isMissing }"
                            >{{ row.folder.isMissing ? '文件夹缺失 · ' : ''
                            }}{{ folderMaterials(row.id).length }} 份资料</small
                          ></span
                        >
                      </button>
                    </div>
                  </td>
                  <td><span class="material-category">文件夹</span></td>
                  <td>{{ folderMaterials(row.id).length }} 份资料</td>
                  <td>{{ date(row.folder.createdAt) }}</td>
                  <td class="star-cell" @click.stop @dblclick.stop>
                    <button
                      class="icon-button"
                      :aria-label="'编辑文件夹 ' + row.folder.name"
                      @click="folderEditor = row.folder"
                    >
                      <MoreHorizontal :size="16" />
                    </button>
                  </td>
                </tr>
                <tr
                  v-else-if="row.material"
                  :class="{
                    selected: store.selected.includes(row.id),
                    missing: row.material.isMissing,
                  }"
                  :aria-selected="store.selected.includes(row.id)"
                  :data-browser-id="row.id"
                  :style="{
                    '--row-depth': row.ancestors.length,
                    '--file-color':
                      store.state.courses.find((c) => c.id === row.material?.courseID)?.colorHex ||
                      'var(--accent)',
                  }"
                  tabindex="0"
                  draggable="true"
                  @pointerdown="prepareDrag($event, row.material)"
                  @click="select($event, row.material)"
                  @dblclick="store.run(() => api.openMaterial(row.id), '已打开资料')"
                  @keydown.enter.self.prevent="
                    store.run(() => api.openMaterial(row.id), '已打开资料')
                  "
                  @contextmenu.prevent="showContext($event, row.material)"
                  @dragstart="drag($event, row.material)"
                >
                  <td class="check-cell" @click.stop>
                    <input
                      type="checkbox"
                      :checked="store.selected.includes(row.id)"
                      :aria-label="'选择 ' + row.material.title"
                      @change="toggle(row.id, $event)"
                    />
                  </td>
                  <td class="tree-name-cell">
                    <span
                      v-for="(ancestor, index) in row.ancestors"
                      :key="ancestor.id"
                      class="folder-guide"
                      aria-hidden="true"
                      :style="{
                        left: 8 + index * 22 + 'px',
                        background: ancestor.colorHex || store.course?.colorHex || 'var(--accent)',
                      }"
                    />
                    <div class="material-name">
                      <div
                        class="file-badge"
                        :data-extension="extension(row.material.originalName)"
                      >
                        {{ extension(row.material.originalName).slice(0, 5) }}
                      </div>
                      <span
                        ><strong>{{ row.material.title }}</strong
                        ><small
                          >{{ row.material.isMissing ? '文件缺失 · ' : ''
                          }}{{
                            store.state.courses.find((c) => c.id === row.material?.courseID)
                              ?.name ?? '未分类'
                          }}{{ row.material.tags ? ' · ' + row.material.tags : '' }}</small
                        ></span
                      >
                    </div>
                  </td>
                  <td>
                    <span class="material-category">{{ row.material.category }}</span>
                  </td>
                  <td>{{ size(row.material.size) }}</td>
                  <td>{{ date(row.material.addedAt) }}</td>
                  <td class="star-cell" @click.stop>
                    <button
                      class="icon-button"
                      :class="{ favorite: row.material.isFavorite }"
                      :aria-label="
                        (row.material.isFavorite ? '取消收藏 ' : '收藏 ') + row.material.title
                      "
                      @click="
                        store.change(
                          () =>
                            api.updateMaterial(row.id, { isFavorite: !row.material!.isFavorite }),
                          '收藏已更新',
                        )
                      "
                    >
                      <Star :size="17" :fill="row.material.isFavorite ? 'currentColor' : 'none'" />
                    </button>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
          <div v-else class="material-grid">
            <article
              v-for="f in folders"
              :key="f.id"
              class="material-cover folder-cover"
              :data-browser-id="f.id"
              tabindex="0"
              role="group"
              :aria-label="'文件夹 ' + f.name"
              :class="{ selected: folderSelected(f.id) }"
              :style="{ '--folder-color': f.colorHex || store.course?.colorHex || 'var(--accent)' }"
              @click="openFolder(f)"
              @keydown.enter.self.prevent="openFolder(f)"
              @dragover.prevent
              @drop="drop($event, f.id)"
            >
              <input
                class="cover-select"
                type="checkbox"
                :aria-label="'选择文件夹内资料 ' + f.name"
                :checked="folderSelected(f.id)"
                :indeterminate="folderPartial(f.id)"
                :disabled="!folderMaterials(f.id).length"
                @click.stop
                @change="toggleFolder(f.id, $event)"
              />
              <div class="folder-cover-art">
                <Folder :size="76" fill="currentColor" :stroke-width="1" />
              </div>
              <strong>{{ f.name }}</strong
              ><span
                >{{ folderMaterials(f.id).length }} 项{{ f.isMissing ? ' · 位置丢失' : '' }}</span
              >
            </article>
            <button
              v-for="m in visible"
              :key="m.id"
              class="material-cover"
              :data-browser-id="m.id"
              :aria-selected="store.selected.includes(m.id)"
              :class="{ selected: store.selected.includes(m.id) }"
              draggable="true"
              @pointerdown="prepareDrag($event, m)"
              @click="select($event, m)"
              @dblclick="showPreview(m.id)"
              @contextmenu.prevent="showContext($event, m)"
              @dragstart="drag($event, m)"
            >
              <span
                class="cover-selection-mark"
                :class="{ checked: store.selected.includes(m.id) }"
                aria-hidden="true"
                >{{ store.selected.includes(m.id) ? '✓' : '' }}</span
              >
              <MaterialThumbnail :material="m" />
              <strong>{{ m.title }}</strong
              ><span>{{ m.isMissing ? '文件缺失' : m.category + ' · ' + size(m.size) }}</span
              ><Star v-if="m.isFavorite" class="cover-star" :size="14" fill="currentColor" />
            </button></div
        ></template>
      </div>
      <MaterialInspector
        v-if="showInspector && selectedMaterial"
        :key="selectedMaterial.id"
        :material="selectedMaterial"
        @close="setInspector(false)"
        @preview="showPreview"
        @quick-look="quickLook"
      />
    </div>
    <div v-if="dropActive" class="drop-label">
      <AppSymbol name="import" :size="25" />松开以导入或移动资料
    </div>
    <FolderEditor
      v-if="folderEditor !== undefined"
      :folder="folderEditor ?? undefined"
      @close="folderEditor = undefined"
    /><PreviewDialog
      v-if="preview"
      :id="preview.id"
      :preview="preview"
      @close="preview = null"
    /><Modal v-if="moving" title="移动资料" @close="moving = false"
      ><form class="form-stack" @submit.prevent="move">
        <p class="muted">
          移动 {{ store.selected.length }} 份资料。外部引用的原文件仍保留在原位置。
        </p>
        <label
          >目标课程<select
            v-choice
            aria-label="目标课程"
            v-model="moveCourseID"
            @change="moveFolderID = ''"
          >
            <option value="">未分类</option>
            <option v-for="c in store.state.courses" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select></label
        ><label
          >目标文件夹<select v-choice aria-label="目标文件夹" v-model="moveFolderID">
            <option value="">资料根目录</option>
            <option v-for="f in moveFolders" :key="f.id" :value="f.id">{{ f.name }}</option>
          </select></label
        >
        <div class="dialog-actions">
          <span class="spacer" /><button type="button" @click="moving = false">取消</button
          ><button class="primary" :disabled="!!store.busy">移动</button>
        </div>
      </form></Modal
    >
  </section>
</template>

<style scoped>
/* MaterialListView's 62pt rows and 22pt tree indentation preserve a calm,
   readable hierarchy at both full width and beside the material inspector. */
.library-heading {
  padding: 22px 24px 14px;
}
.library-heading .heading-line {
  gap: 10px;
}
.library-heading h1 {
  font-size: 26px;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.library-heading .course-options {
  min-width: 22px;
  min-height: 22px;
  width: 22px;
  height: 22px;
  padding: 1px;
  border: 1.5px solid currentColor;
  border-radius: 50%;
  color: var(--accent);
  background: transparent;
  flex-shrink: 0;
}
.library-heading .heading-block > p {
  font-size: 12px;
  line-height: 18px;
  margin-top: 5px;
}
.library-command-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  column-gap: 12px;
  row-gap: 10px;
  padding: 0 24px 14px;
  min-height: 50px;
  flex-shrink: 0;
}
.library-section-title {
  margin-right: auto;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.library-command-bar .filter-bar {
  padding: 0;
  gap: 8px;
  min-width: 0;
}
.library-command-bar .search-field {
  flex: 0 1 164px;
  width: 164px;
  min-width: 100px;
  height: 32px;
  border-color: var(--border);
  background: var(--bg);
}
.library-command-bar .filter-bar > select {
  width: 92px;
  max-width: 112px;
  min-height: 32px;
  padding-left: 9px;
  padding-right: 23px;
  background-color: var(--bg);
}
.library-command-bar .toolbar-controls {
  gap: 8px;
}
.library-command-bar .toolbar-controls > .icon-button,
.library-view-switch button {
  min-width: 34px;
  min-height: 32px;
  width: 34px;
  height: 32px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
}
.library-view-switch {
  gap: 5px;
  padding: 0 0 0 8px;
  border: 0;
  border-left: 1px solid var(--border);
  border-radius: 0;
  background: transparent;
}
.library-view-switch button.active {
  background: var(--accent) !important;
  border-color: var(--accent);
  color: white;
  box-shadow: none;
}
.library-workspace .breadcrumb-bar {
  height: auto;
  min-height: 34px;
  flex-wrap: wrap;
  padding-block: 3px;
  background: var(--surface);
}
.library-workspace .material-canvas {
  container-type: inline-size;
}
.materials-table th {
  height: 29px;
  font-size: 11px;
  color: var(--text);
}
.materials-table th:not(:first-child):not(:last-child)::after {
  content: '';
  position: absolute;
  right: 0;
  top: 7px;
  height: 15px;
  border-right: 1px solid var(--border);
}
.materials-table th:nth-child(1) {
  width: 26px;
}
.materials-table th:nth-child(3) {
  width: 80px;
}
.materials-table th:nth-child(4) {
  width: 84px;
}
.materials-table th:nth-child(5) {
  width: 98px;
}
.materials-table th:nth-child(6) {
  width: 38px;
}
.materials-table th,
.materials-table td {
  padding-inline: 8px;
}
.materials-table td {
  height: 62px;
  border: 0;
  font-size: 11px;
}
.materials-table .check-cell {
  padding-left: 9px;
}
.materials-table .check-cell input {
  opacity: 0;
}
.materials-table tr:hover .check-cell input,
.materials-table tr:focus-within .check-cell input,
.materials-table .check-cell input:checked,
.materials-table .check-cell input:indeterminate {
  opacity: 1;
}
.materials-table tr.selected > td {
  box-shadow:
    inset 0 1px color-mix(in srgb, var(--accent) 28%, transparent),
    inset 0 -1px color-mix(in srgb, var(--accent) 28%, transparent);
}
.materials-table tr.selected > td:first-child {
  border-radius: 9px 0 0 9px;
}
.materials-table tr.selected > td:last-child {
  border-radius: 0 9px 9px 0;
}
.tree-name-cell {
  position: relative;
}
.folder-guide {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 3px;
  border-radius: 3px;
  opacity: 0.85;
  pointer-events: none;
}
.folder-name,
.material-name {
  padding-left: calc(var(--row-depth, 0) * 22px);
  min-width: 0;
}
.folder-name {
  display: flex;
  align-items: center;
}
.folder-disclosure {
  min-width: 18px;
  width: 18px;
  min-height: 26px;
  height: 26px;
  padding: 2px;
  flex-shrink: 0;
  background: transparent;
  color: var(--muted);
}
.folder-disclosure .rotated {
  transform: rotate(90deg);
}
.folder-open {
  min-width: 0;
  gap: 16px;
  padding: 0 6px;
  min-height: 50px;
  border-radius: 5px;
}
.folder-open > svg {
  flex-shrink: 0;
}
.folder-open > span {
  align-items: flex-start;
  text-align: left;
  gap: 4px;
}
.folder-open strong {
  max-width: 100%;
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.folder-open small {
  font-size: 10px;
  color: var(--muted);
  white-space: nowrap;
}
.folder-open small.folder-missing {
  color: var(--danger);
}
.material-name {
  gap: 12px;
  padding-left: calc(var(--row-depth, 0) * 22px + 12px);
}
.material-name > span {
  gap: 4px;
}
.material-name strong {
  font-weight: 600;
}
.materials-table .file-badge {
  width: 34px;
  height: 40px;
  border: 0;
  border-radius: 8px;
  color: var(--file-color, var(--accent));
  background: color-mix(in srgb, var(--file-color, var(--accent)) 9%, var(--bg));
  font-size: 8px;
}
.material-category {
  display: inline-block;
  max-width: 100%;
  padding: 4px 7px;
  border-radius: 4px;
  background: var(--surface);
  font-size: 10px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: middle;
}
@container (max-width: 570px) {
  .materials-table th:nth-child(4),
  .materials-table td:nth-child(4),
  .materials-table th:nth-child(5),
  .materials-table td:nth-child(5) {
    display: none;
  }
  .materials-table th:nth-child(3) {
    width: 68px;
  }
}
@media (max-width: 1200px) {
  .library-command-bar {
    gap: 9px;
  }
  .library-section-title {
    width: 100%;
  }
  .library-command-bar .filter-bar {
    flex: 1;
  }
  .library-command-bar .search-field {
    flex: 1;
  }
  .library-command-bar .toolbar-controls {
    gap: 5px;
  }
}

.selection-bar {
  flex-wrap: wrap;
}
.material-cover {
  min-height: 266px;
  padding: 10px;
  border-radius: 10px;
}
.material-cover strong {
  min-height: 34px;
  font-size: 13px;
  font-weight: 500;
  line-height: 17px;
}
.material-cover .cover-sheet,
.folder-cover-art {
  width: 100%;
  height: 205px;
}
.folder-cover-art {
  width: 100%;
  display: grid;
  place-items: center;
  border-radius: 12px;
  color: var(--folder-color);
  background: color-mix(in srgb, var(--folder-color) 10%, var(--bg));
}
.folder-cover:hover .folder-cover-art svg {
  transform: translateY(-3px);
}
.cover-select,
.cover-selection-mark {
  position: absolute;
  left: 16px;
  top: 16px;
  z-index: 1;
  width: 16px;
  height: 16px;
}
.cover-selection-mark {
  display: grid;
  place-items: center;
  border: 1px solid var(--muted);
  border-radius: 4px;
  background: var(--bg);
  font-size: 11px;
  color: var(--accent);
}
.cover-selection-mark.checked {
  border-color: var(--accent);
  background: var(--selection);
}
.check-cell input[type='checkbox'],
.cover-select {
  appearance: none;
  padding: 0;
  border: 1px solid var(--muted);
  border-radius: 4px;
  background: var(--bg);
  display: inline-grid;
  place-items: center;
}
.check-cell input[type='checkbox']:checked::after,
.cover-select:checked::after {
  content: '✓';
  color: var(--accent);
  font-size: 12px;
}
.check-cell input[type='checkbox']:indeterminate::after,
.cover-select:indeterminate::after {
  content: '−';
  color: var(--accent);
}
@media (prefers-reduced-motion: reduce) {
  .folder-cover:hover .folder-cover-art svg {
    transform: none;
  }
}
</style>
