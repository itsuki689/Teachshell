import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import type { SemesterLibrary } from '../../shared/api';
import { useLibrary } from './library';

export const useSemesters = defineStore('semesters', () => {
  const library = useLibrary();
  const items = ref<SemesterLibrary[]>([]);
  const current = computed(() => items.value.find((item) => item.root === library.snapshot?.root));
  const visible = ref(false);
  const loading = ref(false);
  const error = ref('');
  let request = 0;

  async function load() {
    const id = ++request;
    loading.value = true;
    error.value = '';
    try {
      const result = await window.teachshelf.semesterLibraries();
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
  return { items, current, visible, loading, error, show, load };
});
