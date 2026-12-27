<script setup lang="ts">
import { computed } from 'vue';
import Modal from './Modal.vue';
import ImagePreview from './library/ImagePreview.vue';
import { useLibrary } from '../stores/library';
const api = window.teachshelf;
const props = defineProps<{ preview: { url: string; mime: string; name: string }; id: string }>(),
  emit = defineEmits<{ close: [] }>(),
  store = useLibrary();
const type = computed(() => {
  const m = props.preview.mime;
  return m === 'application/pdf'
    ? 'pdf'
    : m.startsWith('image/') && m !== 'image/svg+xml'
      ? 'image'
      : m.startsWith('video/')
        ? 'video'
        : m.startsWith('audio/')
          ? 'audio'
          : m === 'text/plain'
            ? 'text'
            : 'other';
});
</script>
<template>
  <Modal :title="preview.name" wide @close="emit('close')"
    ><div class="preview-stage">
      <ImagePreview
        v-if="type === 'image'"
        :key="preview.url"
        :url="preview.url"
        :name="preview.name"
      /><video v-else-if="type === 'video'" :src="preview.url" controls /><audio
        v-else-if="type === 'audio'"
        :src="preview.url"
        controls
      /><iframe
        v-else-if="type === 'pdf' || type === 'text'"
        :src="preview.url"
        :title="preview.name"
        :sandbox="type === 'pdf' ? undefined : 'allow-same-origin'"
        referrerpolicy="no-referrer"
      />
      <div v-else class="empty-state">
        <p>此文件格式请使用系统应用预览。</p>
        <button class="primary" @click="store.run(() => api.openMaterial(id), '已打开资料')">
          使用系统应用打开
        </button>
      </div>
    </div></Modal
  >
</template>

<style scoped>
.preview-stage {
  height: min(68vh, 660px);
  display: flex;
  align-items: center;
  justify-content: center;
}
.preview-stage video {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}
.preview-stage iframe {
  border: 0;
  width: 100%;
  height: 100%;
  background: #fff;
}
.preview-stage audio {
  width: min(100%, 500px);
}
</style>
