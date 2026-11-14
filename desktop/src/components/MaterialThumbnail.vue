<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { File } from 'lucide-vue-next';
import type { Material } from '../../shared/model';
import { useLibrary } from '../stores/library';
const props = defineProps<{ material: Material }>(),
  store = useLibrary(),
  element = ref<HTMLElement>(),
  url = ref<string | null>(null);
let observer: IntersectionObserver | undefined,
  visible = false,
  sequence = 0,
  alive = true;
async function load() {
  const request = ++sequence,
    workspace = store.workspaceID;
  url.value = null;
  if (!visible || props.material.isMissing || !store.snapshot) return;
  try {
    const result = await window.teachshelf.thumbnailMaterial(
      props.material.id,
      store.snapshot.root,
    );
    if (alive && request === sequence && workspace === store.workspaceID) url.value = result;
  } catch {}
}
watch(
  () => [
    store.workspaceID,
    props.material.id,
    props.material.storedPath,
    props.material.size,
    store.snapshot?.sequence,
    props.material.isMissing,
  ],
  load,
);
onMounted(() => {
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        visible = true;
        void load();
        observer?.disconnect();
      }
    },
    { rootMargin: '100px' },
  );
  if (element.value) observer.observe(element.value);
});
onUnmounted(() => {
  alive = false;
  sequence++;
  observer?.disconnect();
});
</script>
<template>
  <div ref="element" class="cover-sheet">
    <img v-if="url" :src="url" :alt="material.title + ' 缩略图'" /><template v-else
      ><File :size="46" /><span>{{
        material.originalName.split('.').pop()?.toUpperCase()
      }}</span></template
    >
  </div>
</template>
<style scoped>
.cover-sheet img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
</style>
