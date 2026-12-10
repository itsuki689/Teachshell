<script setup lang="ts">
import { computed, ref } from 'vue';
import { Keyboard, Maximize2, Minimize2 } from 'lucide-vue-next';
import { usePluginWorkbench } from '../../stores/plugin-workbench';
import type { PluginLayoutPanel } from '../../../shared/plugins';
import PluginPageOutlet from './PluginPageOutlet.vue';
import TimetableView from '../../views/TimetableView.vue';
import PlansView from '../../views/PlansView.vue';
const emit = defineEmits<{ website: [] }>();
const workbench = usePluginWorkbench();
const expanded = ref<PluginLayoutPanel>();
const outlets = ref<InstanceType<typeof PluginPageOutlet>[]>([]);
const panels = computed(() => {
  const owner = workbench.layout,
    layout = owner?.manifest.layout;
  if (!owner || !layout) return [];
  return [layout.primary, layout.secondary, layout.tertiary].flatMap((panel) => {
    if (!panel) return [];
    const reference = panel.slice('page:'.length);
    const [pluginID, pageID] = reference.includes('/')
      ? reference.split('/')
      : [owner.manifest.id, reference];
    const page = panel.startsWith('page:')
      ? workbench.pages.find((p) => p.pluginID === pluginID && p.pageID === pageID)
      : undefined;
    const title =
      panel === 'timetable' ? '课表' : panel === 'plans' ? '计划' : (page?.title ?? reference);
    return [{ panel, page, title }];
  });
});
</script>
<template>
  <section
    class="plugin-workbench"
    aria-label="插件工作台"
    :data-plugin-layout="workbench.layout?.manifest.id"
  >
    <article
      v-for="{ panel, page, title } in panels"
      :key="panel"
      :aria-label="title"
      :data-workbench-panel="panel"
      v-show="!expanded || expanded === panel"
    >
      <header class="workbench-panel-bar">
        <h2>{{ title }}</h2>
        <span v-if="page" class="page-provider" :title="page.pluginName + ' · ' + page.pluginID">
          {{ page.pluginName === title ? page.pluginID : page.pluginName }}
        </span>
        <button
          v-if="page"
          class="icon-button"
          aria-label="进入插件内容"
          aria-description="按 F6 返回主窗口"
          title="进入插件内容，按 F6 返回主窗口"
          :disabled="!outlets[0]?.ready"
          @click="outlets[0]?.enterPage()"
        >
          <Keyboard :size="16" />
        </button>
        <button
          v-if="panels.length > 1"
          class="icon-button"
          :aria-label="expanded ? '返回分栏' : '展开' + title"
          :title="expanded ? '返回分栏' : '展开' + title"
          @click="expanded = expanded ? undefined : panel"
        >
          <component :is="expanded ? Minimize2 : Maximize2" :size="14" />
        </button>
      </header>
      <div class="workbench-panel-content" :class="{ compact: !expanded && panels.length > 1 }">
        <TimetableView
          v-if="panel === 'timetable'"
          panel
          :compact="!expanded && panels.length > 1"
          @website="emit('website')"
        />
        <PlansView v-else-if="panel === 'plans'" panel />
        <PluginPageOutlet
          v-else-if="page"
          ref="outlets"
          :key="page.sessionVersion"
          :page="page"
          panel
        />
        <p v-else class="field-note missing-panel" role="status">
          此页面尚不可用。请在插件设置中安装、启用并授权对应插件。
        </p>
      </div>
    </article>
  </section>
</template>
<style scoped>
.plugin-workbench {
  display: flex;
  flex: 1;
  align-items: stretch;
  min-height: 0;
  overflow: auto;
  background: var(--bg);
}
article {
  display: flex;
  flex-direction: column;
  min-width: min(320px, 100%);
  flex: 1;
  min-height: 0;
}
article + article {
  border-left: 1px solid var(--border);
}
.workbench-panel-bar {
  display: flex;
  gap: 6px;
  align-items: center;
  flex: none;
  padding: 3px 8px 3px 14px;
  min-height: 32px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}
.workbench-panel-bar h2,
.page-provider {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.page-provider {
  font-weight: 400;
  color: var(--muted);
}
.workbench-panel-bar button:first-of-type {
  margin-left: auto;
}
.workbench-panel-bar button {
  flex: none;
  width: 24px;
  height: 24px;
  min-height: 24px;
}
.workbench-panel-content {
  display: flex;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: auto;
}
.missing-panel {
  padding: 20px;
}
.compact :deep(.schedule-workspace) {
  display: flex;
  flex-direction: column;
}
.compact :deep(.schedule-options) {
  width: auto;
  height: auto;
  flex: none;
  max-height: 32%;
  border-left: 0;
  border-bottom: 1px solid var(--border);
}
.compact :deep(.schedule-options-scroll) {
  max-height: 15vh;
}
.compact :deep(.schedule-options-heading) {
  display: flex;
  flex-direction: row-reverse;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap-reverse;
  gap: 6px;
  padding: 6px 8px;
}
.compact :deep(.schedule-options-heading .workspace-header) {
  min-height: 0;
  padding: 0;
}
.compact :deep(.schedule-options-heading .schedule-view-switch) {
  margin: 0;
}
.compact :deep(.schedule-datebar) {
  min-width: 0;
  flex-wrap: wrap;
}
.compact :deep(.plan-list-workspace .workspace-header) {
  flex-wrap: wrap;
  padding: 9px 12px;
  gap: 6px;
}
.compact :deep(.plan-list-workspace .workspace-header .heading-block) {
  flex: none;
}
.compact :deep(.plan-list-workspace .filter-bar) {
  display: flex;
  flex-wrap: wrap;
  padding: 7px 12px;
  gap: 5px;
}
.compact :deep(.plan-list-workspace .plans-list-body) {
  display: flex;
  flex-direction: column;
}
.compact :deep(.plan-list-workspace .plans-scroll) {
  min-width: 0;
  flex: 1;
  overflow: auto;
}
.compact :deep(.plan-list-workspace .plan-detail) {
  width: 100%;
  max-height: 25%;
  overflow: auto;
  border-left: 0;
  border-top: 1px solid var(--border);
}
.compact :deep(.plan-list-workspace .plan-columns),
.compact :deep(.plan-list-workspace .plan-row) {
  min-width: 550px;
}
</style>
