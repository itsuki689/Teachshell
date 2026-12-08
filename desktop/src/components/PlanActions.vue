<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue';
import { Pencil, Trash2, Puzzle } from 'lucide-vue-next';
import { pluginActionLimits } from '../../plugin-sdk/contracts';
const props = defineProps<{ x: number; y: number; count: number; hasPluginActions: boolean }>();
const emit = defineEmits<{ edit: []; remove: []; plugins: []; close: [] }>();
const menu = ref<HTMLElement>();
let previous: HTMLElement | null = null;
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
    aria-label="计划操作"
    @keydown="key"
  >
    <button role="menuitem" :disabled="count !== 1" @click="emit('edit')">
      <Pencil :size="15" />编辑计划
    </button>
    <button role="menuitem" :disabled="!count" class="danger-text" @click="emit('remove')">
      <Trash2 :size="15" />删除所选计划
    </button>
    <button
      v-if="hasPluginActions"
      role="menuitem"
      :disabled="count > pluginActionLimits.selection"
      :title="count > pluginActionLimits.selection ? '每次最多选择 100 项计划' : undefined"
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
