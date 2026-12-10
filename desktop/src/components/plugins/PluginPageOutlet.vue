<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Keyboard } from 'lucide-vue-next';
import type {
  PluginPageAppearance,
  PluginPageBounds,
  PluginPageChoice,
} from '../../../shared/plugin-pages';
import { useLibrary } from '../../stores/library';

const props = defineProps<{ page: PluginPageChoice; panel?: boolean }>();
const store = useLibrary(),
  api = window.teachshelf;
const surface = ref<HTMLElement>(),
  issue = ref(''),
  pending = ref(true);
const workspace = store.workspaceID;
const reduced = matchMedia('(prefers-reduced-motion: reduce)'),
  scheme = matchMedia('(prefers-color-scheme: dark)');
const overlays =
  '.modal-backdrop, [aria-modal="true"], [role="menu"], :popover-open, .workspace-search-results, .appearance-curtain, .create-dismiss, .error-toast';
let instanceID = '',
  previous = '',
  frame = 0,
  alive = false;
let resize: ResizeObserver, mutations: MutationObserver;
// Canvas resolves CSS colors into the opaque sRGB hex tokens accepted by the child view.
const swatch = document.createElement('canvas');
swatch.width = swatch.height = 1;
const colors = swatch.getContext('2d', { willReadFrequently: true })!;
function opaqueHex(value: string) {
  colors.fillStyle = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(colors.fillStyle)) return colors.fillStyle;
  colors.fillRect(0, 0, 1, 1);
  const rgb = colors.getImageData(0, 0, 1, 1).data.slice(0, 3);
  return '#' + Array.from(rgb, (n) => n.toString(16).padStart(2, '0')).join('');
}
function appearance(): PluginPageAppearance {
  const root = getComputedStyle(document.documentElement);
  return {
    background: opaqueHex(root.getPropertyValue('--bg')),
    surface: opaqueHex(root.getPropertyValue('--surface')),
    text: opaqueHex(root.getPropertyValue('--text')),
    accent: opaqueHex(root.getPropertyValue('--accent')),
    colorScheme: root.colorScheme === 'dark' ? 'dark' : 'light',
    reducedMotion: reduced.matches,
  };
}
function bounds(): PluginPageBounds | null {
  const el = surface.value;
  if (!el || document.hidden || !el.checkVisibility()) return null;
  let { left, top, right, bottom } = el.getBoundingClientRect();
  left = Math.max(0, left);
  top = Math.max(0, top);
  right = Math.min(innerWidth, right);
  bottom = Math.min(innerHeight, bottom);
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent),
      box = parent.getBoundingClientRect();
    if (style.overflowX !== 'visible') {
      left = Math.max(left, box.left);
      right = Math.min(right, box.right);
    }
    if (style.overflowY !== 'visible') {
      top = Math.max(top, box.top);
      bottom = Math.min(bottom, box.bottom);
    }
  }
  const x = Math.ceil(left),
    y = Math.ceil(top);
  const width = Math.floor(right) - x,
    height = Math.floor(bottom) - y;
  if (width <= 0 || height <= 0) return null;
  for (const item of document.querySelectorAll<HTMLElement>(overlays)) {
    if (!item.checkVisibility()) continue;
    // Host dialogs own the entire window. Other overlays only displace overlapping native content.
    const box = item.getBoundingClientRect();
    if (
      item.matches('[aria-modal="true"]') ||
      (box.left < right && box.right > left && box.top < bottom && box.bottom > top)
    )
      return null;
  }
  return { x, y, width, height };
}
function release() {
  const old = instanceID;
  instanceID = '';
  previous = '';
  if (old) void api.closePluginPage(old).catch(() => {});
}
async function sync() {
  if (!alive || !workspace || workspace !== store.workspaceID || issue.value) return;
  const box = bounds(),
    tokens = appearance(),
    serialized = JSON.stringify([box, tokens]);
  if (previous === serialized) return;
  previous = serialized;
  if (!instanceID && !box) return;
  const opening = !instanceID;
  if (opening) instanceID = crypto.randomUUID();
  const id = instanceID;
  try {
    if (opening && box) {
      await api.openPluginPage({
        instanceID: id,
        pluginID: props.page.pluginID,
        pageID: props.page.pageID,
        packageDigest: props.page.packageDigest,
        sessionVersion: props.page.sessionVersion,
        workspaceID: workspace,
        bounds: box,
        appearance: tokens,
      });
      if (alive && instanceID === id) pending.value = false;
    } else await api.updatePluginPage(id, box, tokens);
  } catch (err) {
    if (!alive || id !== instanceID) return;
    release();
    issue.value = err instanceof Error ? err.message : String(err);
    pending.value = false;
  }
}
function enterPage() {
  if (instanceID && !pending.value && !issue.value)
    void api.focusPluginPage(instanceID).catch(() => {});
}
defineExpose({ enterPage, ready: computed(() => !pending.value && !issue.value) });
function schedule() {
  if (!alive || frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    void sync();
  });
}
function retry() {
  issue.value = '';
  pending.value = true;
  schedule();
}
function visibilityChanged() {
  if (document.hidden) void sync();
  else schedule();
}
const events = ['resize', 'scroll', 'toggle'] as const;
onMounted(() => {
  alive = true;
  resize = new ResizeObserver(schedule);
  resize.observe(surface.value!);
  mutations = new MutationObserver(schedule);
  mutations.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden', 'inert', 'open'],
  });
  mutations.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'data-plugin-theme', 'style'],
  });
  reduced.addEventListener('change', schedule);
  scheme.addEventListener('change', schedule);
  for (const type of events) window.addEventListener(type, schedule, true);
  document.addEventListener('visibilitychange', visibilityChanged);
  schedule();
});
onBeforeUnmount(() => {
  alive = false;
  resize?.disconnect();
  mutations?.disconnect();
  cancelAnimationFrame(frame);
  for (const type of events) window.removeEventListener(type, schedule, true);
  document.removeEventListener('visibilitychange', visibilityChanged);
  reduced.removeEventListener('change', schedule);
  scheme.removeEventListener('change', schedule);
  release();
});
</script>
<template>
  <section
    class="plugin-page-outlet"
    :aria-label="page.title"
    :data-plugin-page="page.pluginID + '/' + page.pageID"
  >
    <header v-if="!panel">
      <h1>{{ page.title }}</h1>
      <span :title="page.pluginID">{{
        page.pluginName === page.title ? page.pluginID : page.pluginName
      }}</span>
      <button
        class="icon-button"
        aria-label="进入插件内容"
        aria-description="按 F6 返回主窗口"
        title="进入插件内容，按 F6 返回主窗口"
        :disabled="pending || !!issue"
        @click="enterPage"
      >
        <Keyboard :size="16" />
      </button>
    </header>
    <div ref="surface" class="plugin-page-surface">
      <div v-if="issue" role="alert">
        <p>{{ issue }}</p>
        <button @click="retry">重新打开页面</button>
      </div>
      <p v-else-if="pending" role="status">正在打开插件页面…</p>
    </div>
  </section>
</template>
<style scoped>
.plugin-page-outlet {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
header {
  flex: none;
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
  overflow-wrap: anywhere;
}
h1 {
  font-size: 17px;
  margin: 0;
}
header span {
  color: var(--muted);
}
header button {
  align-self: center;
  margin-left: auto;
  flex: none;
}
.plugin-page-surface {
  flex: 1;
  min-height: 0;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: var(--bg);
}
[role='alert'],
[role='status'] {
  padding: 16px;
  overflow-wrap: anywhere;
}
</style>
