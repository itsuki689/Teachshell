<script setup lang="ts">
import { File, Folder, FolderOpen, Pencil } from 'lucide-vue-next';
import type { HomeworkEntry } from '../../../shared/api';

defineProps<{ entry: HomeworkEntry; selected: boolean }>();
const emit = defineEmits<{
  select: [entry: HomeworkEntry, event: MouseEvent];
  context: [event: MouseEvent, entry: HomeworkEntry];
  open: [items: HomeworkEntry[]];
  edit: [entry: HomeworkEntry];
  reveal: [entry: HomeworkEntry];
}>();
function modified(value: number) {
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
function fileType(entry: HomeworkEntry) {
  return entry.isDirectory
    ? '文件夹'
    : entry.name.includes('.')
      ? entry.name.split('.').at(-1)?.toUpperCase()
      : '文件';
}
function fileSize(entry: HomeworkEntry) {
  return entry.isDirectory
    ? '—'
    : entry.size < 1024
      ? entry.size + ' B'
      : entry.size < 1048576
        ? (entry.size / 1024).toFixed(1) + ' KB'
        : (entry.size / 1048576).toFixed(1) + ' MB';
}
</script>
<template>
  <div
    class="homework-row"
    role="row"
    :aria-selected="selected"
    :data-homework-path="entry.relativePath"
    tabindex="-1"
    @click="emit('select', entry, $event)"
    @contextmenu.prevent="emit('context', $event, entry)"
    @dblclick="emit('open', [entry])"
  >
    <button class="homework-entry" :aria-label="entry.name">
      <Folder v-if="entry.isDirectory" :size="21" /><File v-else :size="21" /><strong>{{
        entry.name
      }}</strong>
    </button>
    <span class="muted small">{{ modified(entry.modifiedAt) }}</span
    ><span class="muted small">{{ fileType(entry) }}</span
    ><span class="muted small">{{ fileSize(entry) }}</span>
    <div class="homework-actions" @click.stop @dblclick.stop @contextmenu.stop>
      <button class="icon-button" :aria-label="'重命名 ' + entry.name" @click="emit('edit', entry)">
        <Pencil :size="15" /></button
      ><button
        class="icon-button"
        :aria-label="'显示 ' + entry.name"
        @click="emit('reveal', entry)"
      >
        <FolderOpen :size="16" />
      </button>
    </div>
  </div>
</template>
<style scoped>
.homework-row[aria-selected='true'] {
  background: var(--selection);
}
.homework-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.homework-row {
  align-items: center;
  min-height: 42px;
  border-bottom: 1px solid var(--border);
  width: 100%;
  font-size: 13px;
}
.homework-entry {
  flex: 1;
  display: flex;
  gap: 12px;
  align-items: center;
  text-align: left;
  border: 0;
  background: none;
  box-shadow: none;
  min-width: 0;
}
.homework-entry strong {
  font-weight: 450;
  word-break: break-word;
}
.homework-entry svg {
  flex: none;
  color: var(--accent);
}
.homework-actions {
  display: flex;
}
</style>
