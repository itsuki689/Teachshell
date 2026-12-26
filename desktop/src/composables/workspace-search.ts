import { computed, ref, shallowRef, toRaw, watch, type Ref } from 'vue';
import {
  buildSearchIndex,
  emptyPage,
  pageSize,
  previewSize,
  searchIndexes,
  searchKinds,
  type SearchPage,
  type SearchRequest,
} from '../../shared/workspace-search';
import { useLibrary } from '../stores/library';
import { useLibraryCatalog } from '../stores/library-catalog';

export function useWorkspaceSearch(query: Ref<string>, expanded: Ref<boolean>) {
  const store = useLibrary();
  const catalog = useLibraryCatalog();
  const scope = ref('current');
  const filter = ref<SearchRequest['filter']>('all');
  const offset = ref(0);
  const remote = shallowRef<SearchPage>(emptyPage());
  const loading = ref(false);
  const error = ref('');
  const others = computed(() =>
    catalog.items.filter((entry) => entry.root !== store.snapshot?.root),
  );
  const names = computed(() => new Map(catalog.items.map((entry) => [entry.id, entry.name])));
  // Snapshots are replaced on every persisted edit. Never proxy thousands of index rows.
  const localIndex = computed(() => buildSearchIndex(toRaw(store.state)));
  const request = computed(() => ({
    query: query.value.trim(),
    filter: filter.value,
    offset: offset.value,
  }));
  const local = computed(() => {
    if (!expanded.value || !['all', 'current'].includes(scope.value)) return emptyPage();
    return searchIndexes([{ index: localIndex.value }], request.value);
  });

  watch(
    [query, scope, filter],
    () => {
      offset.value = 0;
    },
    { flush: 'sync' },
  );
  watch(others, (entries) => {
    if (
      !entries.length ||
      (!['current', 'all'].includes(scope.value) && !names.value.has(scope.value))
    )
      scope.value = 'current';
  });

  // Results from a previous query, page, catalog or workspace must never be selectable.
  watch([expanded, scope, request, others, local, () => store.workspaceID], (_, __, invalidate) => {
    remote.value = emptyPage();
    error.value = '';
    const workspace = store.workspaceID;
    const target = scope.value;
    loading.value = !!workspace && expanded.value && target !== 'current' && !!others.value.length;
    if (!workspace || !loading.value) return;
    const input = { ...request.value };
    if (input.filter !== 'all')
      input.offset = Math.max(0, input.offset - local.value.counts[input.filter]);
    let cancelled = false;
    const searchRemote = async () => {
      try {
        const page = await window.teachshelf.searchLibraries(workspace, target, input);
        if (!cancelled) remote.value = page;
      } catch {
        if (!cancelled) error.value = '暂时无法搜索其他资料库，请重试。';
      } finally {
        if (!cancelled) loading.value = false;
      }
    };
    const timer = window.setTimeout(() => void searchRemote(), 75);
    invalidate(() => {
      window.clearTimeout(timer);
      cancelled = true;
    });
  });

  const unavailable = computed(() =>
    remote.value.unavailable
      .map((id) => names.value.get(id))
      .filter(Boolean)
      .join('、'),
  );
  const groups = computed(() => {
    const hits = [...local.value.hits, ...remote.value.hits];
    let start = 0;
    return searchKinds
      .map((kind) => {
        const count = local.value.counts[kind] + remote.value.counts[kind];
        const rows = hits
          .filter((row) => row.kind === kind)
          .slice(0, filter.value === 'all' ? previewSize : pageSize);
        const group = { kind, count, start, rows };
        start += rows.length;
        return group;
      })
      .filter((group) => group.count);
  });
  const results = computed(() => groups.value.flatMap((group) => group.rows));
  const total = computed(() => groups.value.reduce((sum, group) => sum + group.count, 0));
  watch([total, loading, error], () => {
    if (!loading.value && !error.value && offset.value && offset.value >= total.value)
      offset.value = 0;
  });
  return {
    scope,
    filter,
    offset,
    others,
    names,
    loading,
    error,
    unavailable,
    groups,
    results,
    total,
  };
}
