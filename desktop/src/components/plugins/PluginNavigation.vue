<script setup lang="ts">
import { PanelsTopLeft, Puzzle } from 'lucide-vue-next';
import { usePluginWorkbench, pageRoute, workbenchRoute } from '../../stores/plugin-workbench';
import { useLibrary } from '../../stores/library';
import { useWorkspaceUI } from '../../stores/workspace-ui';
defineProps<{ top?: boolean }>();
const plugins = usePluginWorkbench(),
  store = useLibrary(),
  ui = useWorkspaceUI();
</script>
<template>
  <nav
    v-if="top || plugins.layout || plugins.pages.length"
    :class="top ? 'plugin-top-navigation' : 'plugin-side-navigation'"
    :aria-label="top ? '顶部导航' : '插件页面'"
  >
    <button
      v-if="plugins.layout"
      :aria-current="store.route === workbenchRoute ? 'page' : undefined"
      @click="store.navigate(workbenchRoute)"
    >
      <PanelsTopLeft :size="16" />插件工作台
    </button>
    <template v-if="top">
      <button
        :aria-current="store.route === 'all' ? 'page' : undefined"
        @click="store.navigate('all')"
      >
        全部资料
      </button>
      <button
        :aria-current="store.route === 'timetable' || store.route === 'plans' ? 'page' : undefined"
        @click="ui.openSchedule()"
      >
        计划
      </button>
      <button
        :aria-current="store.route === 'reminders' ? 'page' : undefined"
        @click="store.navigate('reminders')"
      >
        提醒
      </button>
      <button
        :aria-current="store.route === 'assistant' ? 'page' : undefined"
        @click="store.navigate('assistant')"
      >
        AI 助手
      </button>
    </template>
    <button
      v-for="page in plugins.pages"
      :key="pageRoute(page)"
      :aria-current="store.route === pageRoute(page) ? 'page' : undefined"
      :title="page.pluginName + ' · ' + page.title"
      @click="store.navigate(pageRoute(page))"
    >
      <Puzzle :size="15" /><span>{{ page.title }}</span>
    </button>
    <button
      v-if="top"
      :aria-current="store.route === 'settings' ? 'page' : undefined"
      @click="store.navigate('settings')"
    >
      设置
    </button>
  </nav>
</template>
<style scoped>
nav {
  gap: 3px;
}
.plugin-top-navigation {
  display: flex;
  align-items: center;
  overflow-x: auto;
  flex: none;
  padding: 4px 12px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}
.plugin-side-navigation {
  display: grid;
  padding: 5px 0;
  max-height: 28vh;
  overflow: auto;
  flex-shrink: 0;
}
button {
  border: 0;
  background: transparent;
  justify-content: flex-start;
  min-width: 0;
  gap: 7px;
  white-space: nowrap;
}
button svg {
  flex: none;
}
button span {
  text-overflow: ellipsis;
  overflow: hidden;
}
.plugin-top-navigation button {
  flex: none;
  max-width: 240px;
}
button[aria-current='page'] {
  background: var(--selection);
  color: var(--accent);
}
</style>
