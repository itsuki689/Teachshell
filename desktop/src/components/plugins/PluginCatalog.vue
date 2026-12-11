<script setup lang="ts">
import { computed } from 'vue';
import { ChevronRight, Search, X } from 'lucide-vue-next';
import type { PluginView } from '../../../shared/plugins';
import PluginIcon from './PluginIcon.vue';

const props = defineProps<{ plugins: PluginView[] }>();
const query = defineModel<string>('query', { required: true });
const emit = defineEmits<{ open: [id: string] }>();
const groups = computed(() => {
  const term = query.value.trim().toLowerCase();
  const matches = props.plugins.filter(({ manifest, publisher }) =>
    [manifest.name, manifest.id, publisher?.name].some((text) =>
      text?.toLowerCase().includes(term),
    ),
  );
  return [
    { name: '已安装', items: matches.filter((plugin) => plugin.source === 'external') },
    { name: '内置', items: matches.filter((plugin) => plugin.source !== 'external') },
  ].filter((group) => group.items.length);
});
function state(plugin: PluginView) {
  if (plugin.quarantined) return '已隔离';
  if (plugin.status === 'error') return '需要检查';
  return plugin.enabled ? '已启用' : '已停用';
}
</script>
<template>
  <div class="catalog-search">
    <Search :size="16" aria-hidden="true" />
    <input
      v-model="query"
      type="search"
      aria-label="搜索插件"
      placeholder="搜索插件名称、标识或发布者"
    />
    <button v-if="query" class="icon-button" aria-label="清除搜索" @click="query = ''">
      <X :size="14" />
    </button>
  </div>
  <p v-if="!groups.length" class="empty-search" role="status">没有匹配的插件</p>
  <section v-for="group in groups" :key="group.name" class="catalog-group" :aria-label="group.name">
    <h3>
      {{ group.name }}<span>{{ group.items.length }}</span>
    </h3>
    <div class="plugin-list">
      <button
        v-for="plugin in group.items"
        :key="plugin.manifest.id"
        :data-plugin-entry="plugin.manifest.id"
        :aria-label="plugin.manifest.name"
        :aria-description="state(plugin)"
        :title="plugin.manifest.name + ' · ' + plugin.manifest.id"
        @click="emit('open', plugin.manifest.id)"
      >
        <PluginIcon :plugin="plugin" />
        <span class="entry-name">{{ plugin.manifest.name }}</span>
        <span
          class="entry-state"
          :class="{
            enabled: plugin.enabled,
            issue: plugin.quarantined || plugin.status === 'error',
          }"
        >
          {{ state(plugin) }}
        </span>
        <ChevronRight class="entry-chevron" :size="16" aria-hidden="true" />
      </button>
    </div>
  </section>
</template>
<style scoped>
.catalog-search {
  display: flex;
  align-items: center;
  padding: 0 10px;
  gap: 8px;
  color: var(--muted);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 9px;
}
.catalog-search:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 13%, transparent);
}
.catalog-search input {
  flex: 1;
  min-width: 0;
  background: transparent;
  color: var(--text);
  border: none;
  outline: none;
  padding: 8px 0;
  min-height: 36px;
  box-shadow: none;
  font-size: 13px;
}
.catalog-search input::-webkit-search-cancel-button {
  display: none;
}
.catalog-search .icon-button {
  margin-right: -5px;
}
.catalog-group {
  margin-top: 23px;
}
h3 {
  display: flex;
  gap: 7px;
  align-items: baseline;
  font-size: 13px;
  font-weight: 600;
  margin: 0 2px 8px;
}
h3 span,
.empty-search {
  color: var(--muted);
  font-size: 12px;
  font-weight: 400;
}
.empty-search {
  text-align: center;
  padding: 35px 0;
}
.plugin-list {
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 11px;
}
.plugin-list button {
  display: flex;
  width: 100%;
  gap: 13px;
  padding: 13px 15px;
  border: 0;
  border-radius: 0;
  background: transparent;
  text-align: left;
}
.plugin-list button:first-child {
  border-radius: 10px 10px 0 0;
}
.plugin-list button:last-child {
  border-bottom-left-radius: 10px;
  border-bottom-right-radius: 10px;
}
.plugin-list button + button {
  border-top: 1px solid var(--border);
}
.plugin-list button:hover {
  background: var(--surface);
}
.entry-name {
  flex: 1;
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
  font-size: 14px;
  font-weight: 550;
}
.entry-state,
.entry-chevron {
  color: var(--muted);
}
.entry-state {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.entry-state::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--subtle);
}
.entry-state.enabled::before {
  background: var(--accent);
}
.entry-state.issue::before {
  background: var(--danger);
}
.entry-state.issue {
  color: var(--danger);
}
</style>
