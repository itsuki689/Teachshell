import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { materialBrowserRows, type MaterialBrowserRow } from '../../shared/material-browser';
import { compareMaterials } from '../../shared/ordering';
import type { MaterialFolder } from '../../shared/model';
import { materialSearchMatches } from '../../shared/workspace-ui';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';

export function extension(name: string) {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase() : '文件';
}

export function useMaterialBrowser() {
  const store = useLibrary();
  const api = window.teachshelf;
  const ui = useWorkspaceUI();
  const { libraryLayout: layout } = storeToRefs(ui);
  const query = ref(''),
    category = ref(''),
    format = ref(''),
    sort = ref<string>(store.course?.materialSort ?? 'time');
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
      if (isScoped.value && m.courseID !== store.courseID) return false;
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
  const hasFilters = computed(() => query.value || category.value || format.value);
  const expandedFolders = ref(new Set<string>());
  const browserRows = computed<MaterialBrowserRow[]>(() => {
    if (!isScoped.value)
      return visible.value.map((material) => ({
        id: material.id,
        material,
        ancestors: [],
        materialIDs: [material.id],
        expanded: false,
      }));
    if (ui.semester && store.course?.semester !== ui.semester) return [];
    return materialBrowserRows({
      folders: store.state.materialFolders.filter((folder) => folder.courseID === store.courseID),
      materials: visible.value,
      rootID: store.folderID,
      expanded: expandedFolders.value,
      filtered: !!hasFilters.value,
      query: query.value,
      allowFolderMatch: !category.value && !format.value,
    });
  });
  const coverRows = computed(() => browserRows.value.filter((row) => !row.ancestors.length));
  const renderedRows = computed(() =>
    layout.value === 'list' ? browserRows.value : coverRows.value,
  );
  const browserMaterials = computed(() =>
    renderedRows.value.flatMap((row) => (row.material ? [row.material] : [])),
  );
  const selectableIDs = computed(() => [
    ...new Set(renderedRows.value.flatMap((row) => row.materialIDs)),
  ]);
  const materialCount = computed(() => selectableIDs.value.length);
  async function toggleExpanded(folder: MaterialFolder) {
    if (!(await store.requestLeave())) return;
    const next = new Set(expandedFolders.value);
    if (next.has(folder.id)) next.delete(folder.id);
    else next.add(folder.id);
    expandedFolders.value = next;
  }
  const canReorder = computed(
    () => !!store.courseID && !hasFilters.value && sort.value === 'custom',
  );
  function openFolder(f?: MaterialFolder) {
    void store.navigate(store.route, f?.id);
  }
  watch(
    () => store.workspaceID,
    () => {
      expandedFolders.value = new Set();
    },
  );
  return {
    layout,
    query,
    category,
    format,
    sort,
    isScoped,
    currentFolder,
    breadcrumbs,
    categories,
    formats,
    hasFilters,
    browserRows,
    coverRows,
    renderedRows,
    browserMaterials,
    selectableIDs,
    materialCount,
    expandedFolders,
    toggleExpanded,
    openFolder,
    canReorder,
  };
}

export type MaterialBrowser = ReturnType<typeof useMaterialBrowser>;
