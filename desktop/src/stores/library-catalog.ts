import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import type { LibraryEntry, LibraryKind } from '../../shared/api';
import { useLibrary } from './library';

export const libraryKindLabels: Record<LibraryKind, string> = {
  general: '普通资料库',
  semester: '学期资料库',
};

export const useLibraryCatalog = defineStore('library-catalog', () => {
  const library = useLibrary();
  const items = ref<LibraryEntry[]>([]);
  const current = computed(() => items.value.find((item) => item.root === library.snapshot?.root));
  const currentKindLabel = computed(() => current.value && libraryKindLabels[current.value.kind]);
  const visible = ref(false);
  const loading = ref(false);
  const error = ref('');
  let request = 0;

  async function load() {
    const id = ++request;
    loading.value = true;
    error.value = '';
    try {
      const result = await window.teachshelf.listLibraries();
      if (id === request) items.value = result;
    } catch (cause) {
      if (id === request) error.value = String(cause);
    } finally {
      if (id === request) loading.value = false;
    }
  }
  watch(
    () => library.workspaceID,
    (workspace) => {
      visible.value = false;
      items.value = [];
      if (workspace) void load();
    },
    { immediate: true, flush: 'sync' },
  );
  function show() {
    if (library.busy || !library.workspaceID) return;
    visible.value = true;
    void load();
  }
  return { items, current, currentKindLabel, visible, loading, error, show, load };
});
