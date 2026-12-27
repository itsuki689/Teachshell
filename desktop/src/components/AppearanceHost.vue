<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch, watchEffect } from 'vue';
import { Check } from 'lucide-vue-next';
import DayNightArtwork from './DayNightArtwork.vue';
import { AppearanceCurtain, contrastColor, cssColor, rainbow } from '../../shared/appearance';
import { useAppearance } from '../stores/appearance';
import { usePluginWorkbench } from '../stores/plugin-workbench';
import { useLibrary } from '../stores/library';
const workbench = usePluginWorkbench(),
  appearance = useAppearance(),
  library = useLibrary();
const scheme = matchMedia('(prefers-color-scheme: dark)'),
  reduced = matchMedia('(prefers-reduced-motion: reduce)'),
  contrast = matchMedia('(prefers-contrast: more)');
const systemDark = ref(scheme.matches),
  applied = ref(appearance.mode),
  active = ref(false),
  opacity = ref<number[]>([]),
  direction = ref('top'),
  colors = ref<string[]>([]),
  moreContrast = ref(contrast.matches);
const dark = computed(
  () => applied.value === 'dark' || (applied.value === 'system' && systemDark.value),
);
const requestedDark = computed(
  () => appearance.mode === 'dark' || (appearance.mode === 'system' && systemDark.value),
);
const curtain = new AppearanceCurtain((mode) => {
  applied.value = mode;
});
const toggleRoot = ref<HTMLElement>(),
  showMenu = ref(false);
const menuID = useId();
async function openMenu() {
  showMenu.value = true;
  await nextTick();
  toggleRoot.value?.querySelector<HTMLElement>('[role=menuitemradio]')?.focus();
}
function outside(event: Event) {
  if (!toggleRoot.value?.contains(event.target as Node)) showMenu.value = false;
}
function menuKey(event: KeyboardEvent) {
  if (!showMenu.value) {
    if (
      event.key === 'ArrowDown' ||
      event.key === 'ContextMenu' ||
      (event.shiftKey && event.key === 'F10')
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (library.snapshot) void openMenu();
    }
    return;
  }
  if (event.key === 'Escape') {
    showMenu.value = false;
    toggleRoot.value?.querySelector('button')?.focus();
    event.stopPropagation();
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const items = [
      ...(toggleRoot.value?.querySelectorAll<HTMLElement>('[role=menuitemradio]') ?? []),
    ];
    items[
      (items.indexOf(document.activeElement as HTMLElement) + (event.key === 'ArrowDown' ? 1 : 2)) %
        3
    ]?.focus();
  }
}
let frame = 0;
function render() {
  opacity.value = [...curtain.opacity];
  active.value = curtain.phase !== 'idle';
  direction.value = curtain.settings.direction;
  colors.value =
    curtain.settings.colorMode === 'rainbow'
      ? [...rainbow]
      : Array(10).fill(curtain.settings.colorHex);
}
function tick(now: number) {
  curtain.tick(now);
  render();
  frame = active.value ? requestAnimationFrame(tick) : 0;
}
function request(preview = false) {
  curtain.request(
    appearance.mode,
    appearance.transition,
    performance.now(),
    !reduced.matches && !document.hidden,
    preview,
  );
  render();
  if (active.value && !frame) frame = requestAnimationFrame(tick);
}
function finish() {
  curtain.finish();
  render();
  cancelAnimationFrame(frame);
  frame = 0;
}
function mediaChanged() {
  systemDark.value = scheme.matches;
  moreContrast.value = contrast.matches;
  if (reduced.matches || document.hidden) finish();
}
watch(
  () => appearance.mode,
  () => request(),
);
watch(
  () => appearance.previewSequence,
  () => request(true),
);
watch(
  () => appearance.transition.isEnabled,
  (enabled) => {
    if (!enabled && active.value) finish();
  },
  { flush: 'sync' },
);
watch(
  () => library.workspaceID,
  () => {
    curtain.request(appearance.mode, appearance.transition, performance.now(), false);
    finish();
  },
  { flush: 'post' },
);
watchEffect(() => {
  const root = document.documentElement,
    provider = workbench.theme,
    motionProvider = workbench.motion,
    theme = provider?.manifest.theme,
    motion = motionProvider?.manifest.motion,
    palette = dark.value ? theme?.dark : theme?.light,
    source = palette?.accent ?? appearance.previewColor ?? library.state.accentColor;
  if (provider && palette) root.dataset.pluginTheme = provider.manifest.id;
  else delete root.dataset.pluginTheme;
  if (motionProvider && motion) root.dataset.pluginMotion = motionProvider.manifest.id;
  else delete root.dataset.pluginMotion;
  root.style.setProperty('--plugin-background', palette?.background ?? '');
  root.style.setProperty('--plugin-surface', palette?.surface ?? '');
  root.style.setProperty('--plugin-text', palette?.text ?? '');
  root.toggleAttribute('data-plugin-radius', theme?.radius !== undefined);
  root.style.setProperty('--plugin-radius', theme?.radius === undefined ? '' : theme.radius + 'px');
  root.style.setProperty('--plugin-motion-duration', motion ? motion.duration + 'ms' : '');
  root.style.setProperty('--plugin-motion-easing', motion?.easing ?? '');
  root.dataset.theme = applied.value;
  root.dataset.courseBorders = String(library.state.showCourseBorders !== false);
  const ink = cssColor(
    contrastColor(
      source,
      palette?.background ?? (dark.value ? '#242628' : '#FFFFFF'),
      moreContrast.value ? 7 : 4.5,
    ),
  );
  root.style.setProperty('--accent', ink);
  root.style.setProperty(
    '--accent-on-surface',
    cssColor(
      contrastColor(
        source,
        palette?.surface ?? (dark.value ? '#303235' : '#F4F4F5'),
        moreContrast.value ? 7 : 4.5,
      ),
    ),
  );
  root.style.setProperty('--accent-source', source);
  root.style.setProperty(
    '--accent-control',
    cssColor(contrastColor(source, '#FFFFFF', moreContrast.value ? 7 : 4.5)),
  );
  root.style.setProperty(
    '--selection',
    `color-mix(in srgb, ${ink} ${dark.value ? 22 : 12}%, var(--bg))`,
  );
});
onMounted(() => {
  window.addEventListener('pointerdown', outside);
  window.addEventListener('focusin', outside);
  scheme.addEventListener('change', mediaChanged);
  reduced.addEventListener('change', mediaChanged);
  contrast.addEventListener('change', mediaChanged);
  document.addEventListener('visibilitychange', mediaChanged);
});
onUnmounted(() => {
  window.removeEventListener('pointerdown', outside);
  window.removeEventListener('focusin', outside);
  finish();
  scheme.removeEventListener('change', mediaChanged);
  reduced.removeEventListener('change', mediaChanged);
  contrast.removeEventListener('change', mediaChanged);
  document.removeEventListener('visibilitychange', mediaChanged);
});
</script>
<template>
  <div ref="toggleRoot" class="day-night-control" @keydown="menuKey">
    <button
      class="day-night-toggle"
      :class="{ dark: requestedDark }"
      :style="{ zIndex: active ? 10001 : undefined }"
      :disabled="!library.snapshot"
      :aria-label="requestedDark ? '切换浅色外观' : '切换深色外观'"
      :title="requestedDark ? '切换浅色外观' : '切换深色外观'"
      aria-haspopup="menu"
      :aria-expanded="showMenu"
      :aria-controls="menuID"
      @contextmenu.prevent="openMenu"
      @click="appearance.save({ appearance: requestedDark ? 'light' : 'dark' })"
    >
      <DayNightArtwork :dark="requestedDark" />
    </button>
    <div v-if="showMenu" :id="menuID" class="appearance-menu" role="menu" aria-label="外观模式菜单">
      <button
        v-for="[mode, label] in [
          ['system', '跟随系统'],
          ['light', '浅色'],
          ['dark', '深色'],
        ] as const"
        :key="mode"
        role="menuitemradio"
        :aria-label="label"
        :aria-checked="appearance.mode === mode"
        @click="
          showMenu = false;
          appearance.save({ appearance: mode });
        "
      >
        {{ label
        }}<span aria-hidden="true"><Check v-if="appearance.mode === mode" :size="14" /></span>
      </button>
    </div>
  </div>
  <Teleport to="body">
    <div v-if="active" class="appearance-curtain" :data-direction="direction" aria-hidden="true">
      <div
        v-for="(alpha, i) in opacity"
        :key="i"
        :style="{
          opacity: alpha,
          background: colors[i],
          order: direction === 'bottom' || direction === 'right' ? 9 - i : i,
        }"
      />
    </div>
  </Teleport>
</template>
<style>
.day-night-control {
  position: relative;
  display: flex;
  align-items: center;
  height: 36px;
  width: 120px;
  flex: 0 0 auto;
  -webkit-app-region: no-drag;
}
@media (max-width: 1150px) {
  .day-night-control {
    width: 72px;
  }
}
.appearance-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 8px);
  z-index: 10002;
  width: 150px;
  padding: 5px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  box-shadow: var(--shadow);
}
.appearance-menu button {
  display: flex;
  width: 100%;
  justify-content: space-between;
  border: 0;
  background: transparent;
}
.appearance-menu button:hover {
  background: var(--selection);
}

.day-night-toggle {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 72px;
  height: 29px;
  min-height: 29px;
  flex-shrink: 0;
  border: 0;
  border-radius: 20px;
  padding: 0;
  background: transparent;
  -webkit-app-region: no-drag;
}
.appearance-curtain {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: flex;
  flex-direction: column;
  pointer-events: none;
}
.appearance-curtain[data-direction='left'],
.appearance-curtain[data-direction='right'] {
  flex-direction: row;
}
.appearance-curtain > div {
  flex: 1;
  min-height: 0;
  min-width: 0;
}
.course-marker {
  width: 12px;
  height: 12px;
  border-radius: 3px;
}
:root[data-course-borders='true'] .course-row {
  border-color: color-mix(in srgb, var(--course-color) 50%, transparent);
}
:root[data-course-borders='false'] .course-row {
  border-color: transparent;
}
:root[data-course-borders='false'] .course-row.active {
  border-color: transparent;
}
</style>
