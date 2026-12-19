<script lang="ts">
// Keep the palette independent of course colors and file-opening permissions.
const inks = new Map<string, string>();
for (const [extensions, light, dark] of [
  ['PDF', '#982834', '#ffa09c'],
  ['PPT PPTX PPTM KEY ODP DPS', '#893a0e', '#ffb47d'],
  ['DOC DOCX DOCM PAGES RTF ODT WPS', '#20529a', '#93bfff'],
  ['XLS XLSX XLSM CSV TSV NUMBERS ODS ET', '#115c40', '#83d3a8'],
  ['TXT MD MARKDOWN LOG', '#48536a', '#c0bfda'],
  ['EPUB MOBI AZW AZW3', '#654437', '#e9b79d'],
  ['JPG JPEG PNG HEIC HEIF GIF WEBP TIFF TIF SVG BMP AVIF', '#664297', '#c6adff'],
  ['MP4 MOV M4V MKV WEBM AVI', '#8b3367', '#f9a2d2'],
  ['MP3 M4A WAV AAC FLAC OGG OPUS', '#005b68', '#76d4e0'],
  ['ZIP RAR 7Z TAR GZ BZ2 XZ', '#734c0b', '#ead07e'],
]) {
  for (const ext of extensions.split(' ')) inks.set(ext, `light-dark(${light}, ${dark})`);
}
</script>

<script setup lang="ts">
import { computed } from 'vue';
import { File } from 'lucide-vue-next';
import { extension } from '../composables/useMaterialBrowser';

const props = defineProps<{ name: string; cover?: boolean }>();
const ext = computed(() => extension(props.name));
</script>

<template>
  <div
    class="format-icon"
    :class="cover ? 'format-cover' : 'file-badge'"
    :data-extension="ext"
    :style="{ '--format-ink': inks.get(ext) }"
  >
    <File v-if="cover" :size="46" :stroke-width="1" aria-hidden="true" />
    <span :title="ext.length > 4 ? ext : undefined">{{ ext }}</span>
  </div>
</template>

<style scoped>
.format-icon {
  --format-ink: light-dark(#515360, #bfc5d0);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--format-ink);
  /* A stable paper color keeps small labels legible on selected rows and plugin themes. */
  background: color-mix(in srgb, var(--format-ink) 12%, light-dark(#fff, #242628));
  font-size: 9px;
  font-weight: 650;
}
.file-badge {
  width: 34px;
  height: 40px;
  flex-shrink: 0;
  border-radius: 8px;
}
.format-cover {
  width: 100%;
  height: 100%;
  border-radius: inherit;
  gap: 9px;
  letter-spacing: 1px;
}
.format-icon span {
  max-width: calc(100% - 2px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
@media (prefers-contrast: more) {
  .format-icon {
    color: color-mix(in srgb, var(--format-ink) 75%, light-dark(black, white));
  }
}
</style>
