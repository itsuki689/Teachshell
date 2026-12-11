<script lang="ts">
import { Puzzle, Settings, SlidersHorizontal } from 'lucide-vue-next';
import type { Component } from 'vue';
import type { ShortcutIcon } from '../../stores/plugin-workbench';

export const shortcutSymbols = {
  puzzle: { icon: Puzzle, label: '拼图' },
  settings: { icon: Settings, label: '齿轮' },
  sliders: { icon: SlidersHorizontal, label: '滑块' },
} satisfies Record<ShortcutIcon, { icon: Component; label: string }>;
</script>

<script setup lang="ts">
import { computed } from 'vue';
import type { PluginView } from '../../../shared/plugins';
import { usePluginWorkbench } from '../../stores/plugin-workbench';

const props = defineProps<{ plugin: PluginView; locked: boolean }>();
const workbench = usePluginWorkbench();
const selected = computed(() => workbench.shortcutIcon(props.plugin));
</script>

<template>
  <div class="setting-row shortcut-options">
    <strong>入口图标</strong>
    <div class="segmented" role="group" aria-label="入口图标">
      <button
        v-for="({ icon, label }, value) in shortcutSymbols"
        :key="value"
        type="button"
        :aria-label="label"
        :title="label"
        :aria-pressed="selected === value"
        :class="{ active: selected === value }"
        :disabled="locked || plugin.quarantined"
        @click="workbench.setShortcutIcon(plugin, value)"
      >
        <component :is="icon" :size="16" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.shortcut-options {
  flex-wrap: wrap;
  gap: 8px;
}
</style>
