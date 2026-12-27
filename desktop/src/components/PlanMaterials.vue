<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Paperclip } from 'lucide-vue-next';
import type { MaterialPreview } from '../../shared/api';
import { useLibrary, type PlanOrigin } from '../stores/library';
import PreviewDialog from './PreviewDialog.vue';

const props = defineProps<{ ids: string[]; origin?: PlanOrigin }>();
const store = useLibrary(),
  api = window.teachshelf;
const links = computed(() => props.ids.map((id) => ({ id, file: store.materialsByID.get(id) })));
const preview = ref<MaterialPreview & { id: string }>();
let request = 0;
function cancelPreview() {
  request++;
  preview.value = undefined;
}
onBeforeUnmount(cancelPreview);
watch(() => props.ids.join(','), cancelPreview);
async function showPreview(id: string) {
  const sequence = ++request;
  const result = await store.read(
    () => api.previewMaterial(id),
    '预览已打开',
    () =>
      sequence === request &&
      !store.materialsByID.get(id)?.isMissing &&
      store.materialsByID.has(id),
  );
  if (result) preview.value = { id, ...result };
}
</script>

<template>
  <section v-if="links.length" class="plan-materials" aria-label="关联资料">
    <h3><Paperclip :size="13" />关联资料 · {{ links.length }}</h3>
    <div v-for="{ id, file } in links" :key="id" class="linked-file">
      <template v-if="file">
        <strong>{{ file.originalName }}</strong>
        <span v-if="file.isMissing" class="danger-text">文件缺失</span>
        <div class="linked-actions">
          <button
            :disabled="file.isMissing || !!store.busy"
            :aria-label="'打开 ' + file.originalName"
            @click="store.run(() => api.openMaterial(id), '已打开资料')"
          >
            打开
          </button>
          <button
            :disabled="file.isMissing || !!store.busy"
            :aria-label="'预览 ' + file.originalName"
            @click="showPreview(id)"
          >
            预览
          </button>
          <button
            :disabled="!!store.busy"
            :aria-label="'定位 ' + file.originalName"
            title="在资料库中显示"
            @click="store.revealMaterial(id, origin)"
          >
            定位
          </button>
        </div>
      </template>
      <span v-else class="muted">找不到关联资料记录</span>
    </div>
    <Teleport to="body">
      <PreviewDialog v-if="preview" :id="preview.id" :preview="preview" @close="cancelPreview" />
    </Teleport>
  </section>
</template>

<style scoped>
.plan-materials {
  border-top: 1px solid var(--border);
  margin-top: 10px;
  padding-top: 10px;
  font-size: 12px;
}
h3,
.linked-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
h3 {
  font-size: 12px;
  color: var(--muted);
}
.linked-file {
  display: grid;
  gap: 6px;
  margin-top: 10px;
  overflow-wrap: anywhere;
}
.linked-actions button {
  min-height: 26px;
  padding: 3px 8px;
  font-size: 12px;
}
</style>
