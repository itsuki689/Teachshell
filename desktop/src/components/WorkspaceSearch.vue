<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue';
import {
  BookOpen,
  CalendarDays,
  ClipboardCheck,
  FileText,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
} from 'lucide-vue-next';
import { useWorkspaceSearch } from '../composables/workspace-search';
import { pageSize, searchKinds, type WorkspaceSearchResult } from '../../shared/workspace-search';
import { useLibrary } from '../stores/library';
const props = defineProps<{ activate: (result: WorkspaceSearchResult) => Promise<boolean> }>();
const store = useLibrary(),
  query = ref(''),
  active = ref(0),
  opened = ref(false),
  selecting = ref(false),
  root = ref<HTMLElement>(),
  input = ref<HTMLInputElement>();
const listID = `workspace-search-${useId()}`;
const panel = ref<HTMLElement>();
const expanded = computed(() => opened.value && !!query.value.trim() && !!store.snapshot);
const {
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
} = useWorkspaceSearch(query, expanded);
const labels = { course: '课程', material: '资料', assignment: '作业', plan: '计划' },
  icons = { course: BookOpen, material: FileText, assignment: ClipboardCheck, plan: CalendarDays };
function source(result: WorkspaceSearchResult) {
  return result.libraryID
    ? names.value.get(result.libraryID)
    : scope.value === 'all'
      ? '当前库'
      : '';
}
watch([scope, query, filter, offset], () => {
  if (panel.value) panel.value.scrollTop = 0;
  if (opened.value) input.value?.focus();
});
const optionID = (index: number) => `${listID}-${index}`;
watch(results, (rows, oldRows) => {
  const previous = oldRows[active.value];
  active.value = Math.max(0, rows.indexOf(previous));
});
watch(query, (text) => {
  if (!text.trim()) {
    scope.value = 'current';
    filter.value = 'all';
  }
});
watch(() => store.workspaceID, reset);
watch(
  () => store.route,
  () => {
    opened.value = false;
  },
);
function reset() {
  query.value = '';
  opened.value = false;
  active.value = 0;
}
function focus() {
  if (!store.snapshot || store.busy || selecting.value) return;
  input.value?.focus();
  input.value?.select();
  opened.value = true;
}
defineExpose({ focus });
function outside(event: Event) {
  if (!root.value?.contains(event.target as Node)) opened.value = false;
}
async function choose(result: WorkspaceSearchResult) {
  if (store.busy || selecting.value) return;
  const workspace = store.workspaceID;
  selecting.value = true;
  opened.value = false;
  try {
    if (await props.activate(result)) {
      reset();
      input.value?.blur();
    } else if (workspace === store.workspaceID) {
      input.value?.focus();
      opened.value = true;
    }
  } finally {
    selecting.value = false;
  }
}
async function key(event: KeyboardEvent) {
  // Enter confirms an IME candidate before it can activate a search result.
  if (event.isComposing || event.keyCode === 229) return;
  if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    if (results.value.length) {
      active.value = !expanded.value
        ? event.key === 'ArrowDown'
          ? 0
          : results.value.length - 1
        : (active.value + (event.key === 'ArrowDown' ? 1 : -1) + results.value.length) %
          results.value.length;
      opened.value = true;
      await nextTick();
      document.getElementById(optionID(active.value))?.scrollIntoView({ block: 'nearest' });
    }
  } else if (event.key === 'Enter') {
    event.preventDefault();
    if (results.value[active.value]) await choose(results.value[active.value]);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    reset();
  } else if (event.key === 'Tab') {
    const hasMore = groups.value.some((group) => group.count > group.rows.length);
    // Keep the filters keyboard-accessible when a single library has more than six hits.
    if (event.shiftKey || (!others.value.length && filter.value === 'all' && !hasMore))
      opened.value = false;
  }
}
onMounted(() => {
  window.addEventListener('pointerdown', outside);
  window.addEventListener('focusin', outside);
});
onUnmounted(() => {
  window.removeEventListener('pointerdown', outside);
  window.removeEventListener('focusin', outside);
});
</script>
<template>
  <div ref="root" class="workspace-search" role="search" aria-label="全局搜索">
    <div class="workspace-search-field">
      <Search :size="17" aria-hidden="true" />
      <input
        ref="input"
        v-model="query"
        role="combobox"
        aria-label="搜索课程、资料和计划"
        aria-autocomplete="list"
        :aria-expanded="expanded"
        :aria-controls="listID"
        :aria-activedescendant="expanded && results[active] ? optionID(active) : undefined"
        :aria-busy="selecting || loading"
        maxlength="500"
        :disabled="!store.snapshot"
        placeholder="搜索课程、资料与计划"
        title="全局搜索 · ⌘ / Ctrl K"
        autocomplete="off"
        spellcheck="false"
        @focus="opened = !selecting"
        @input="opened = true"
        @keydown="key"
      />
      <button
        v-if="query"
        class="clear-search"
        aria-label="清除全局搜索"
        title="清除搜索"
        @click="
          reset();
          focus();
        "
      >
        <X :size="14" />
      </button>
    </div>
    <div
      v-if="expanded"
      ref="panel"
      class="workspace-search-results"
      @keydown.esc.stop.prevent="reset"
    >
      <div class="search-controls">
        <select v-if="others.length" v-model="scope" aria-label="搜索范围">
          <option value="current">当前资料库</option>
          <option value="all">全部资料库</option>
          <option v-for="entry in others" :key="entry.id" :value="entry.id">
            {{ entry.name }}{{ entry.archived ? '（已归档）' : '' }}
          </option>
        </select>
        <select v-model="filter" aria-label="结果类型">
          <option value="all">全部类型</option>
          <option v-for="kind in searchKinds" :key="kind" :value="kind">{{ labels[kind] }}</option>
        </select>
        <span class="search-hint" role="status">{{ loading ? '搜索中…' : total + ' 项' }}</span>
        <template v-if="filter !== 'all' && total > pageSize">
          <button
            aria-label="上一页"
            class="icon-button"
            :disabled="!offset"
            @click="offset -= pageSize"
          >
            <ChevronLeft :size="14" />
          </button>
          <span class="search-hint"
            >{{ Math.floor(offset / pageSize) + 1 }}/{{ Math.ceil(total / pageSize) }}</span
          >
          <button
            aria-label="下一页"
            class="icon-button"
            :disabled="offset + pageSize >= total"
            @click="offset += pageSize"
          >
            <ChevronRight :size="14" />
          </button>
        </template>
      </div>
      <p v-if="error || unavailable" class="search-warning" role="status">
        {{ error || '已跳过暂时无法读取的资料库：' + unavailable }}
      </p>
      <p v-if="!loading && !error && !results.length" class="search-empty" role="status">
        没有匹配的课程、资料或计划。
      </p>
      <div :id="listID" role="listbox" aria-label="全局搜索结果">
        <div
          v-for="{ kind, count, rows, start } in groups"
          :key="kind"
          class="search-result-group"
          role="group"
          :aria-label="labels[kind]"
        >
          <div class="group-heading">
            <h3 aria-hidden="true">{{ labels[kind] }}</h3>
            <button
              v-if="filter === 'all' && count > rows.length"
              class="show-more"
              :aria-label="'查看全部' + labels[kind]"
              @click="filter = kind"
            >
              查看全部 {{ count }} 项
            </button>
          </div>
          <button
            v-for="(result, i) in rows"
            :id="optionID(start + i)"
            :key="[result.libraryID, kind, result.id].join('/')"
            role="option"
            tabindex="-1"
            class="search-result"
            :class="{ active: start + i === active }"
            :aria-selected="start + i === active"
            :aria-label="
              '打开' +
              labels[kind] +
              ' ' +
              result.title +
              (source(result) ? ' · ' + source(result) : '')
            "
            :disabled="selecting || !!store.busy"
            @mouseenter="active = start + i"
            @pointerdown.prevent
            @click="choose(result)"
          >
            <component :is="icons[kind]" :size="18" :style="{ color: result.color }" />
            <span
              ><strong>{{ result.title }}</strong
              ><small :title="result.detail">{{ result.detail }}</small></span
            >
            <span class="search-result-kind" :title="source(result)">{{
              source(result) || labels[kind]
            }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
<style scoped>
.workspace-search {
  position: relative;
  flex: 1;
  min-width: 120px;
  max-width: 520px;
  margin: 0 auto;
  -webkit-app-region: no-drag;
}
.workspace-search-field {
  display: flex;
  align-items: center;
  height: 34px;
  padding: 0 12px;
  gap: 8px;
  border-radius: 18px;
  background: var(--surface);
  color: var(--muted);
}
.workspace-search-field:focus-within {
  box-shadow: inset 0 0 0 1.5px var(--accent);
}
.workspace-search-field input {
  width: 100%;
  min-width: 0;
  min-height: 0;
  height: 100%;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  font-size: 12px;
  color: var(--text);
  text-overflow: ellipsis;
}
.workspace-search-field input::placeholder {
  color: var(--muted);
}
.clear-search {
  flex: 0 0 22px;
  width: 22px;
  height: 22px;
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 50%;
  color: var(--muted);
  background: transparent;
}
.workspace-search-results {
  position: absolute;
  z-index: 120;
  top: calc(100% + 8px);
  left: 0;
  width: 100%;
  min-width: 340px;
  max-height: min(430px, calc(100vh - 76px));
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow);
  background: var(--bg);
}
.search-controls,
.group-heading {
  display: flex;
  align-items: center;
  gap: 4px;
}
.search-controls {
  position: sticky;
  top: -8px;
  z-index: 1;
  padding: 6px 0;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}
.search-controls select {
  min-width: 0;
  max-width: 52%;
  height: 26px;
  min-height: 0;
  font-size: 11px;
  padding: 2px 5px;
  text-overflow: ellipsis;
}
.search-controls select[aria-label='结果类型'] {
  flex: 0 0 85px;
}
.search-controls button {
  width: 22px;
  height: 24px;
  min-height: 0;
  padding: 0;
  flex: none;
}
.search-controls .search-hint:first-of-type {
  margin-left: auto;
}
.group-heading {
  justify-content: space-between;
}
.show-more {
  border: 0;
  background: transparent;
  font-size: 11px;
  color: var(--accent);
  padding: 3px 6px;
  min-height: 0;
}
.search-warning {
  color: var(--muted);
  font-size: 11px;
  padding: 6px;
  overflow-wrap: anywhere;
}
.search-hint {
  white-space: nowrap;
  padding: 3px 5px;
  font-size: 11px;
  color: var(--muted);
}
.search-empty {
  padding: 22px 8px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}
.search-result-group h3 {
  font-size: 11px;
  color: var(--muted);
  margin: 10px 5px 4px;
}
.search-result {
  scroll-margin-top: 42px;
  display: flex;
  align-items: center;
  width: 100%;
  text-align: left;
  gap: 9px;
  padding: 8px;
  border: 0;
  background: transparent;
  margin: 2px 0;
}
.search-result.active {
  background: var(--accent-soft);
}
.search-result > span:first-of-type {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}
.search-result strong,
.search-result small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.search-result strong {
  font-size: 12px;
}
.search-result small {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
}
.search-result-kind {
  max-width: 34%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--muted);
  font-size: 10px;
  flex-shrink: 0;
}
</style>
