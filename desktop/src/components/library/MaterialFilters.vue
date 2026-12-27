<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { ListFilter, X } from 'lucide-vue-next';
import type { MaterialBrowser, MaterialScope } from '../../composables/useMaterialBrowser';
import { useLibrary } from '../../stores/library';

const props = defineProps<{ browser: MaterialBrowser }>();
const { scope, setScope, setFilter, format, formats, category, categories, resetFilters } =
  props.browser;
const store = useLibrary();
const panelID = useId();
const panel = ref<HTMLElement>();
// A native popover would paint above the app's unsaved-changes dialog.
watch(
  () => store.confirmRequest,
  (request) => {
    if (request && panel.value?.matches(':popover-open')) panel.value.hidePopover();
  },
);
const scopes = [
  { value: 'all', label: '全部', title: '全部资料' },
  { value: 'favorites', label: '收藏', title: '我的收藏' },
  { value: 'recent', label: '最近', title: '最近打开' },
  { value: 'unassigned', label: '未分类', title: '未分类' },
] as const;
const options = computed(() => scopes.filter((s) => !store.courseID || s.value !== 'unassigned'));
const summary = computed(() =>
  [
    scope.value !== 'all' && scopes.find((s) => s.value === scope.value)?.label,
    format.value,
    category.value,
  ]
    .filter(Boolean)
    .join(' · '),
);

function choose(value: MaterialScope) {
  panel.value?.hidePopover();
  void setScope(value);
}
function change(field: 'format' | 'category', event: Event) {
  const select = event.currentTarget as HTMLSelectElement;
  const value = select.value;
  // Keep the previous value until an inspector with unsaved edits approves leaving.
  select.value = field === 'format' ? format.value : category.value;
  void setFilter(field, value);
}
function escape(event: KeyboardEvent) {
  if (!panel.value?.matches(':popover-open')) return;
  event.preventDefault();
  event.stopPropagation();
  panel.value.hidePopover();
}
</script>

<template>
  <div class="material-filters" :class="{ filtered: !!summary }" @keydown.esc="escape">
    <button
      class="filter-toggle"
      aria-label="筛选资料"
      :title="summary || '筛选资料'"
      :popovertarget="panelID"
    >
      <ListFilter :size="17" />
      <span>{{ summary || '筛选' }}</span>
    </button>
    <button
      v-if="summary"
      class="filter-reset"
      aria-label="重置资料筛选"
      title="重置资料筛选"
      @click="resetFilters()"
    >
      <X :size="13" />
    </button>
    <div :id="panelID" ref="panel" popover="auto" class="filter-panel">
      <div class="segmented" role="group" aria-label="资料范围">
        <button
          v-for="item in options"
          :key="item.value"
          :aria-label="item.title"
          :title="item.title"
          :aria-pressed="scope === item.value"
          :class="{ active: scope === item.value }"
          :autofocus="scope === item.value"
          @click="choose(item.value)"
        >
          {{ item.label }}
        </button>
      </div>
      <label
        >文件格式
        <select v-choice :value="format" aria-label="格式筛选" @change="change('format', $event)">
          <option value="">全部格式</option>
          <option v-for="f in formats" :key="f">{{ f }}</option>
        </select>
      </label>
      <label
        >资料类别
        <select
          v-choice
          :value="category"
          aria-label="类别筛选"
          @change="change('category', $event)"
        >
          <option value="">全部类别</option>
          <option v-for="c in categories" :key="c">{{ c }}</option>
        </select>
      </label>
    </div>
  </div>
</template>

<style scoped>
.material-filters {
  anchor-name: --material-filters;
  display: flex;
  height: 32px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
}
.material-filters.filtered,
.material-filters:has(:popover-open) {
  border-color: var(--accent);
  color: var(--accent);
}
.filter-toggle,
.filter-reset {
  padding: 0 9px;
  min-height: 0;
  border: 0;
  background: transparent;
  font-size: 12px;
}
.filter-toggle span {
  max-width: 9em;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.filtered .filter-toggle {
  padding-right: 3px;
}
.filter-reset {
  padding: 0 6px;
}
.filter-panel {
  position: fixed;
  position-anchor: --material-filters;
  margin: 0;
  inset: auto;
  top: calc(anchor(bottom) + 6px);
  left: clamp(8px, anchor(center) - 140px, 100vw - 288px);
  width: 280px;
  max-height: 60vh;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--bg);
  color: var(--text);
  font-size: 13px;
  box-shadow:
    0 6px 20px #0002,
    0 1px 3px #0001;
}
.segmented button {
  flex: 1;
  min-height: 28px;
}
.filter-panel label {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 14px;
  margin-top: 10px;
}
@container library-toolbar (max-width: 660px) {
  .filter-toggle span {
    max-width: 5em;
  }
}
</style>
