import { ref } from 'vue';
import type { HomeworkEntry, ImportResult } from '../../shared/api';
import type { HomeworkAction } from '../components/HomeworkActions.vue';
import { useLibrary } from '../stores/library';
import type { useHomeworkSelection } from './useHomeworkSelection';

export interface HomeworkLocation {
  workspace: string | undefined;
  course: string;
  relative: string;
}

export function useHomeworkFiles(
  { chosen, contextMenu }: ReturnType<typeof useHomeworkSelection>,
  {
    location,
    sameLocation,
    go,
    load,
    ready,
  }: {
    location: () => HomeworkLocation;
    sameLocation: (target: HomeworkLocation) => boolean;
    go: (relative: string) => Promise<void>;
    load: () => Promise<boolean | undefined>;
    ready: () => boolean;
  },
) {
  const store = useLibrary();
  const api = window.teachshelf;
  const dropActive = ref(false);

  async function openItems(items: HomeworkEntry[] = chosen.value): Promise<void> {
    contextMenu.value = undefined;
    if (items.length === 1 && items[0].isDirectory) return go(items[0].relativePath);
    const target = location();
    for (const item of items) {
      if (!sameLocation(target)) return;
      await store.run(() => api.openHomework(target.course || undefined, item.relativePath));
    }
  }
  async function copyPaths(paths = chosen.value.map((entry) => entry.relativePath)) {
    contextMenu.value = undefined;
    const expected = store.workspaceGuard();
    if (!paths.length || !expected) return;
    const target = location();
    await store.read(
      () => api.copyHomeworkPaths(target.course || undefined, paths, expected),
      '作业路径已复制',
    );
  }
  async function act(action: HomeworkAction) {
    if (action === 'copy') return copyPaths();
    if (action === 'open') return openItems();
    contextMenu.value = undefined;
    const target = location();
    for (const item of chosen.value) {
      if (!sameLocation(target)) return;
      await store.read(() => api.revealHomework(target.course || undefined, item.relativePath));
    }
  }

  async function finishImport(target: HomeworkLocation, result?: ImportResult) {
    if (result && sameLocation(target)) {
      await load();
      if (!sameLocation(target)) return;
      store.status = `已复制 ${result.imported} 份，跳过 ${result.skipped} 份`;
      if (result.errors.length) store.error = result.errors.join('\n');
    }
  }

  async function importFiles(directories = false) {
    if (!ready()) return;
    const target = location();
    const result = await store.run(() =>
      api.importHomework(target.course || undefined, target.relative, directories),
    );

    await finishImport(target, result);
  }

  function dragOver(event: DragEvent) {
    event.preventDefault();
    const accept = !!event.dataTransfer?.types.includes('Files') && ready() && !store.busy;
    dropActive.value = accept;
    if (event.dataTransfer) event.dataTransfer.dropEffect = accept ? 'copy' : 'none';
  }
  function leaveDrop(event: DragEvent) {
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node))
      dropActive.value = false;
  }
  async function drop(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    dropActive.value = false;
    const expected = store.workspaceGuard();
    if (!ready() || store.busy || !expected) return;
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (!files.length) return;
    const target = location();
    const result = await store.run(() =>
      api.importDroppedHomework(files, target.course || undefined, target.relative, expected),
    );

    await finishImport(target, result);
  }
  function reveal(path: string) {
    const target = location();
    return store.run(() => api.revealHomework(target.course || undefined, path));
  }

  return { openItems, copyPaths, act, importFiles, dropActive, dragOver, leaveDrop, drop, reveal };
}
