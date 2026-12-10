<script setup lang="ts">
import type { PluginView } from '../../../shared/plugins';
import { usePluginWorkbench, type WorkbenchKind } from '../../stores/plugin-workbench';
defineProps<{ plugin: PluginView; locked: boolean }>();
const workbench = usePluginWorkbench();
const options: readonly { kind: WorkbenchKind; title: string }[] = [
  { kind: 'theme', title: '主题' },
  { kind: 'motion', title: '动效' },
  { kind: 'layout', title: '工作台布局' },
];
</script>
<template>
  <p v-for="page in plugin.manifest.pages" :key="page.id" class="field-note">
    导航页面 · {{ page.title }}
  </p>
  <div
    v-if="options.some((o) => plugin.manifest[o.kind])"
    class="setting-actions workbench-options"
  >
    <template v-for="{ kind, title } in options" :key="kind">
      <button
        v-if="plugin.manifest[kind]"
        type="button"
        :aria-pressed="workbench.isChosen(plugin, kind)"
        :disabled="locked || !workbench.eligible(plugin, kind)"
        @click="
          workbench.isChosen(plugin, kind) ? workbench.clear(kind) : workbench.choose(kind, plugin)
        "
      >
        {{ workbench.isChosen(plugin, kind) ? '取消使用' : '使用' }}{{ title }}
      </button>
    </template>
  </div>
</template>
<style scoped>
.workbench-options {
  flex-wrap: wrap;
  margin-block: 8px 12px;
}
</style>
