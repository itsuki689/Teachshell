<script setup lang="ts">
import { computed } from 'vue';
import {
  AppWindow,
  CalendarDays,
  Globe,
  Landmark,
  Layers,
  ListChecks,
  PanelsTopLeft,
  Palette,
  Puzzle,
  ShieldAlert,
  Sparkles,
} from 'lucide-vue-next';
import type { PluginView } from '../../../shared/plugins';

const props = defineProps<{ plugin: PluginView }>();
const symbol = computed(() => {
  const { manifest, quarantined, source } = props.plugin;
  if (quarantined) return { icon: ShieldAlert, tone: 'warning' };
  if (manifest.permissions.includes('timetable.read')) return { icon: CalendarDays, tone: 'jade' };
  if (source === 'builtin') return { icon: Landmark, tone: 'indigo' };
  if (manifest.navigation) return { icon: Puzzle, tone: 'amber' };
  if (manifest.layout) return { icon: PanelsTopLeft, tone: 'indigo' };
  if (manifest.theme) return { icon: Palette, tone: 'rose' };
  if (manifest.motion) return { icon: Sparkles, tone: 'amber' };
  if (manifest.pages?.length) return { icon: AppWindow, tone: 'blue' };
  if (manifest.actions?.length) return { icon: ListChecks, tone: 'jade' };
  if (manifest.allowedHosts.length) return { icon: Globe, tone: 'blue' };
  return { icon: Layers, tone: 'indigo' };
});
</script>

<template>
  <span class="plugin-icon" :class="symbol.tone" aria-hidden="true">
    <component :is="symbol.icon" :stroke-width="1.8" />
  </span>
</template>

<style scoped>
.plugin-icon {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: var(--plugin-icon-size, 39px);
  aspect-ratio: 1;
  border-radius: 24%;
  background: color-mix(in srgb, currentColor 11%, var(--bg));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 8%, transparent);
}
.plugin-icon svg {
  width: 56%;
  height: 56%;
}
.jade {
  color: light-dark(#167569, #72d6c5);
}
.indigo {
  color: light-dark(#6352ae, #bbaaff);
}
.amber {
  color: light-dark(#a55819, #ffbb76);
}
.blue {
  color: light-dark(#296ca8, #8acaff);
}
.rose {
  color: light-dark(#aa4879, #f5a8c8);
}
.warning {
  color: var(--danger);
}
</style>
