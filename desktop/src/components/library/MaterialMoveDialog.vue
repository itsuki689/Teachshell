<script setup lang="ts">
import { computed, ref } from 'vue';
import { useLibrary } from '../../stores/library';
import Modal from '../Modal.vue';
const emit = defineEmits<{ close: [] }>();
const store = useLibrary(),
  api = window.teachshelf;
const moveCourseID = ref(store.courseID ?? ''),
  moveFolderID = ref('');
const moveFolders = computed(() =>
  store.state.materialFolders.filter(
    (f) => f.courseID === (moveCourseID.value || undefined) && !f.isMissing,
  ),
);
async function move() {
  const result = await store.change(
    () =>
      api.moveMaterials(
        [...store.selected],
        moveCourseID.value || undefined,
        moveFolderID.value || undefined,
      ),
    '资料已移动',
  );
  if (result) {
    emit('close');
    store.selected = [];
  }
}
</script>

<template>
  <Modal title="移动资料" @close="emit('close')">
    <form class="form-stack" @submit.prevent="move">
      <p class="muted">移动 {{ store.selected.length }} 份资料。外部引用的原文件仍保留在原位置。</p>
      <label
        >目标课程<select
          v-choice
          aria-label="目标课程"
          v-model="moveCourseID"
          @change="moveFolderID = ''"
        >
          <option value="">未分类</option>
          <option v-for="c in store.state.courses" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select></label
      ><label
        >目标文件夹<select v-choice aria-label="目标文件夹" v-model="moveFolderID">
          <option value="">资料根目录</option>
          <option v-for="f in moveFolders" :key="f.id" :value="f.id">{{ f.name }}</option>
        </select></label
      >
      <div class="dialog-actions">
        <span class="spacer" /><button type="button" @click="emit('close')">取消</button
        ><button class="primary" :disabled="!!store.busy">移动</button>
      </div>
    </form></Modal
  >
</template>
