import { onUnmounted, ref, watch } from 'vue';
import type { MaterialPreview } from '../../shared/api';
import type { Material } from '../../shared/model';
import type { MaterialAction } from '../components/MaterialActions.vue';
import { useLibrary } from '../stores/library';
import type { MaterialBrowser } from './useMaterialBrowser';
import type { MaterialSelection } from './useMaterialSelection';

export function useMaterialFileActions(
  { canReorder }: MaterialBrowser,
  { selectForContext }: MaterialSelection,
) {
  const store = useLibrary(),
    api = window.teachshelf;
  const moving = ref(false);
  const dropActive = ref(false);
  const preview = ref<(MaterialPreview & { id: string }) | null>(null);
  let active = true,
    previewSequence = 0,
    pendingPreview: string | undefined;
  watch(
    [() => store.route, () => store.selected.join(',')],
    () => {
      previewSequence++;
      pendingPreview = undefined;
    },
    { flush: 'sync' },
  );
  const reorderTargetID = ref('');
  async function beginMove() {
    if (await store.requestLeave()) moving.value = true;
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
  async function showContext(event: Pick<MouseEvent, 'clientX' | 'clientY'>, material: Material) {
    if (!store.busy && (await selectForContext(material)))
      contextMenu.value = { x: event.clientX, y: event.clientY };
  }
  async function materialAction(action: MaterialAction) {
    contextMenu.value = undefined;
    const id = store.selected[0];
    if (!id) return;
    if (action === 'copy') await copyFiles();
    else if (action === 'zip') await exportZip();
    else if (action === 'move') await beginMove();
    else if (action === 'remove') await remove();
    else if (action === 'preview') await showPreview(id);
    else if (action === 'open') await store.run(() => api.openMaterial(id), '已打开资料');
    else if (action === 'quickLook') await quickLook(id);
    else if (action === 'reveal')
      await store.read(() => api.revealMaterial(id), '已在文件管理器显示');
  }
  watch(
    () => [store.workspaceID, store.route, store.folderID, store.selected.join(',')],
    () => {
      contextMenu.value = undefined;
    },
  );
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
  async function drop(
    e: DragEvent,
    targetFolderID: string | null | undefined = store.folderID,
    beforeID?: string,
  ) {
    e.preventDefault();
    e.stopPropagation();
    const folderID = targetFolderID === null ? undefined : targetFolderID;
    dropActive.value = false;
    reorderTargetID.value = '';
    const raw = e.dataTransfer?.getData('application/x-teachshelf-ids');
    if (raw) {
      try {
        const ids: unknown = JSON.parse(raw);
        if (Array.isArray(ids) && ids.length && ids.every((v) => typeof v === 'string')) {
          const siblings = ids.every((id) =>
            store.state.materials.some(
              (material) =>
                material.id === id &&
                material.courseID === store.courseID &&
                material.folderID === folderID,
            ),
          );
          if (canReorder.value && siblings)
            await store.change(
              () => api.reorderMaterials(ids, beforeID, workspaceGuard()),
              '资料顺序已更新',
            );
          else
            await store.change(
              () => api.moveMaterials(ids, store.courseID, folderID),
              '资料已移动',
            );
        }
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
  onUnmounted(() => {
    active = false;
    previewSequence++;
  });
  return {
    moving,
    preview,
    contextMenu,
    copyingFiles,
    dropActive,
    reorderTargetID,
    beginMove,
    remove,
    copyFiles,
    exportZip,
    exportCopies,
    showContext,
    materialAction,
    quickLook,
    showPreview,
    drop,
    leaveDrop,
  };
}

export type MaterialFileActions = ReturnType<typeof useMaterialFileActions>;
