<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue';
import type { MaterialFolder } from '../../shared/model';
const props = defineProps<{
  x: number;
  y: number;
  folder: MaterialFolder;
  expanded: boolean;
  trigger: HTMLElement;
}>();
const emit = defineEmits<{
  close: [];
  open: [folder: MaterialFolder];
  toggle: [folder: MaterialFolder];
  edit: [folder: MaterialFolder];
  reveal: [folder: MaterialFolder];
  dissolve: [folder: MaterialFolder];
}>();
const menu = ref<HTMLElement>();
let previous: HTMLElement | null = null;
function key(event: KeyboardEvent) {
  if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault();
    event.stopPropagation();
    emit('close');
    return;
  }
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    const items = Array.from(menu.value!.querySelectorAll('button'));
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    items[
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    ]?.focus();
  }
}
function outside(event: PointerEvent) {
  if (!menu.value?.contains(event.target as Node)) emit('close');
}
onMounted(async () => {
  // A secondary click may focus the nested name button. Return to the browser
  // row/card so folder navigation keys continue to work after dismissing the menu.
  previous = props.trigger;
  menu.value!.showPopover();
  await nextTick();
  if (!menu.value?.isConnected) return;
  const bounds = menu.value!.getBoundingClientRect();
  menu.value!.style.left = Math.max(6, Math.min(props.x, innerWidth - bounds.width - 6)) + 'px';
  menu.value!.style.top = Math.max(6, Math.min(props.y, innerHeight - bounds.height - 6)) + 'px';
  menu.value!.querySelector('button')?.focus();
  document.addEventListener('pointerdown', outside);
});
onUnmounted(() => {
  document.removeEventListener('pointerdown', outside);
  if (previous?.isConnected) previous.focus({ preventScroll: true });
});
</script>
<template>
  <div
    ref="menu"
    popover="manual"
    role="menu"
    aria-label="文件夹操作"
    class="folder-actions"
    @keydown="key"
  >
    <button
      role="menuitem"
      @click="
        emit('open', folder);
        emit('close');
      "
    >
      进入文件夹
    </button>
    <button
      role="menuitem"
      @click="
        emit('toggle', folder);
        emit('close');
      "
    >
      {{ expanded ? '收起文件夹' : '展开文件夹' }}
    </button>
    <button
      role="menuitem"
      @click="
        emit('reveal', folder);
        emit('close');
      "
    >
      在文件管理器中显示
    </button>
    <button
      role="menuitem"
      @click="
        emit('edit', folder);
        emit('close');
      "
    >
      编辑名称与颜色…
    </button>
    <button
      role="menuitem"
      @click="
        emit('dissolve', folder);
        emit('close');
      "
    >
      解散文件夹…
    </button>
  </div>
</template>
<style scoped>
.folder-actions {
  position: fixed;
  margin: 0;
  padding: 5px;
  min-width: 180px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--bg);
  color: var(--text);
  box-shadow: 0 8px 28px #0003;
}
.folder-actions > button {
  width: 100%;
  justify-content: flex-start;
  border: 0;
  font-size: 12px;
}
</style>
