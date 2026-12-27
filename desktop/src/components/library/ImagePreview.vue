<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { Maximize, ZoomIn, ZoomOut } from 'lucide-vue-next';

defineProps<{ url: string; name: string }>();
const viewport = ref<HTMLDivElement>();
const image = ref<HTMLImageElement>();
const naturalWidth = ref(0);
// Without an explicit scale the image fits its container, including after a resize.
const scale = ref<number>();

async function zoom(factor?: number) {
  const view = viewport.value,
    img = image.value;
  if (!view || !img?.naturalWidth) return;
  const rect = img.getBoundingClientRect(),
    bounds = view.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = (bounds.left + view.clientWidth / 2 - rect.left) / rect.width;
  const y = (bounds.top + view.clientHeight / 2 - rect.top) / rect.height;
  scale.value =
    factor === undefined
      ? 1
      : Math.min(8, Math.max(0.01, (rect.width / img.naturalWidth) * factor));
  await nextTick();
  // Preserve the point the reader is looking at when zooming a scrolled image.
  view.scrollLeft = x * img.clientWidth - view.clientWidth / 2;
  view.scrollTop = y * img.clientHeight - view.clientHeight / 2;
}
</script>

<template>
  <div class="image-preview">
    <div class="image-tools" role="group" aria-label="图片缩放">
      <button
        class="icon-button"
        aria-label="缩小"
        title="缩小"
        :disabled="!naturalWidth || scale === 0.01"
        @click="zoom(0.8)"
      >
        <ZoomOut :size="17" />
      </button>
      <output>{{ scale === undefined ? '适应' : Math.round(scale * 100) + '%' }}</output>
      <button
        class="icon-button"
        aria-label="放大"
        title="放大"
        :disabled="!naturalWidth || scale === 8"
        @click="zoom(1.25)"
      >
        <ZoomIn :size="17" />
      </button>
      <button :aria-pressed="scale === 1" :disabled="!naturalWidth" @click="zoom()">
        原始大小
      </button>
      <button :aria-pressed="scale === undefined" @click="scale = undefined">
        <Maximize :size="14" />适应窗口
      </button>
    </div>
    <div ref="viewport" class="image-scroll" tabindex="0" aria-label="图片预览">
      <img
        ref="image"
        :src="url"
        :alt="name"
        :style="scale === undefined ? undefined : { width: naturalWidth * scale + 'px' }"
        :class="{ fit: scale === undefined }"
        @load="naturalWidth = image?.naturalWidth ?? 0"
      />
    </div>
  </div>
</template>

<style scoped>
.image-preview {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  height: 100%;
}
.image-tools {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.image-tools button {
  font-size: 12px;
}
output {
  font-variant-numeric: tabular-nums;
  width: 48px;
  text-align: center;
}
.image-tools [aria-pressed='true'] {
  background: var(--selection);
  border-color: var(--accent);
}
.image-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  display: flex;
}
img {
  margin: auto;
  flex: none;
}
img.fit {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}
</style>
