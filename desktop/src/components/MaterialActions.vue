<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue';
import {
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  MoveRight,
  Trash2,
  Eye,
  Puzzle,
  ScanSearch,
} from 'lucide-vue-next';
import { pluginActionLimits } from '../../plugin-sdk/contracts';
export type MaterialAction =
  'quickLook' | 'copy' | 'zip' | 'open' | 'reveal' | 'preview' | 'move' | 'remove';
const props = defineProps<{ x: number; y: number; count: number; hasPluginActions: boolean }>();
const emit = defineEmits<{ action: [value: MaterialAction]; plugins: []; close: [] }>();
const mac = /Mac/.test(navigator.platform);
const menu = ref<HTMLElement>();
let previous: HTMLElement | null = null;
const actions: { value: MaterialAction; label: string; icon: typeof Copy; single?: boolean }[] = [
  { value: 'open', label: '用系统应用打开', icon: ExternalLink, single: true },
  ...(mac
    ? [{ value: 'quickLook' as const, label: '快速查看', icon: ScanSearch, single: true }]
    : []),
  { value: 'preview', label: '预览', icon: Eye, single: true },
  { value: 'reveal', label: '在文件管理器中显示', icon: FolderOpen, single: true },
  { value: 'copy', label: '复制文件', icon: Copy },
  { value: 'zip', label: '导出为 ZIP…', icon: Download },
  { value: 'move', label: '移动到…', icon: MoveRight },
  { value: 'remove', label: '移除记录', icon: Trash2 },
];
function outside(event: PointerEvent) {
  if (!menu.value?.contains(event.target as Node)) emit('close');
}
function key(event: KeyboardEvent) {
  if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault();
    event.stopPropagation();
    emit('close');
    return;
  }
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    event.stopPropagation();
    const nodes = Array.from(
      menu.value!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
    );
    const index = nodes.indexOf(document.activeElement as HTMLButtonElement);
    nodes[
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? nodes.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + nodes.length) % nodes.length
    ]?.focus();
  }
}
onMounted(async () => {
  previous = document.activeElement as HTMLElement;
  menu.value!.showPopover();
  await nextTick();
  if (!menu.value?.isConnected) return;
  const rect = menu.value.getBoundingClientRect();
  menu.value!.style.left = Math.max(6, Math.min(props.x, innerWidth - rect.width - 6)) + 'px';
  menu.value!.style.top = Math.max(6, Math.min(props.y, innerHeight - rect.height - 6)) + 'px';
  menu.value!.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('resize', close);
  window.addEventListener('blur', close);
});
function close() {
  emit('close');
}
onUnmounted(() => {
  document.removeEventListener('pointerdown', outside, true);
  window.removeEventListener('resize', close);
  window.removeEventListener('blur', close);
  if (previous?.isConnected) previous.focus({ preventScroll: true });
});
</script>
<template>
  <div
    ref="menu"
    popover="manual"
    class="material-actions"
    role="menu"
    aria-label="资料操作"
    @keydown="key"
  >
    <button
      v-for="action in actions"
      :key="action.value"
      role="menuitem"
      :disabled="action.single && count !== 1"
      @click="emit('action', action.value)"
    >
      <component :is="action.icon" :size="15" /><span>{{ action.label }}</span
      ><small v-if="action.value === 'copy'">{{ mac ? '⌘C' : 'Ctrl+C' }}</small>
      <small v-if="action.value === 'quickLook'" aria-hidden="true">⌘Y</small>
    </button>
    <button
      v-if="hasPluginActions"
      role="menuitem"
      :disabled="count > pluginActionLimits.selection"
      :title="count > pluginActionLimits.selection ? '每次最多选择 100 份资料' : undefined"
      @click="emit('plugins')"
    >
      <Puzzle :size="15" />插件操作…
    </button>
  </div>
</template>
<style scoped>
.material-actions {
  position: fixed;
  inset: auto;
  width: 230px;
  margin: 0;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--choice-surface, var(--bg));
  color: var(--text);
  box-shadow: 0 6px 20px #0003;
}
.material-actions button {
  display: flex;
  width: 100%;
  gap: 9px;
  justify-content: flex-start;
  border: 0;
  border-radius: 5px;
  background: transparent;
  font-size: 13px;
  padding: 7px 9px;
}
.material-actions button:hover,
.material-actions button:focus-visible {
  background: var(--selection);
}
.material-actions small {
  margin-left: auto;
  font-size: 11px;
  color: var(--muted);
}
</style>
