<script setup lang="ts">
import { computed, ref } from 'vue';
import { renderMarkdown } from './markdown';

const props = defineProps<{ source: string }>();
const raw = ref(false);
const blocks = computed(() => renderMarkdown(props.source));
const MarkdownBlocks = () => blocks.value;
</script>

<template>
  <div class="markdown-preview">
    <button v-if="blocks" class="text-button" @click="raw = !raw">
      {{ raw ? '阅读模式' : '查看源码' }}
    </button>
    <span v-else class="field-note">内容较多，已切换到源码。</span>
    <pre v-if="raw || !blocks" tabindex="0">{{ source }}</pre>
    <article v-else tabindex="0" aria-label="Markdown 预览"><MarkdownBlocks /></article>
  </div>
</template>

<style scoped>
.markdown-preview {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}
article,
pre {
  width: 100%;
  flex: 1;
  overflow: auto;
  margin: 0;
  padding: 16px;
  background: var(--surface);
  border-radius: 8px;
  overflow-wrap: anywhere;
  line-height: 1.7;
}
article {
  font-size: 15px;
  user-select: text;
}
article :deep(:is(h1, h2, h3, h4, h5, h6)) {
  margin: 1.2em 0 0.45em;
  line-height: 1.4;
}
article :deep(h1) {
  font-size: 1.6em;
}
article :deep(h2) {
  font-size: 1.35em;
}
article :deep(h3) {
  font-size: 1.12em;
}
article :deep(p) {
  margin-bottom: 0.85em;
  white-space: pre-line;
}
article :deep(blockquote) {
  padding-left: 1em;
  border-left: 3px solid var(--accent);
  margin: 0.6em 0;
}
article :deep(hr) {
  border: 0;
  border-top: 1px solid var(--border);
}
article :deep(code) {
  padding: 2px 4px;
  border-radius: 4px;
  background: var(--bg);
  font-size: 0.92em;
}
article :deep(pre) {
  background: var(--bg);
  border-radius: 8px;
}
article :deep(pre),
pre {
  padding: 12px;
  white-space: pre-wrap;
}
article :deep(pre code) {
  padding: 0;
}
article :deep(> :first-child) {
  margin-top: 0;
}
</style>
