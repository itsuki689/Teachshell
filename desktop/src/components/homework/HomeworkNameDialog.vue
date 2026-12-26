<script setup lang="ts">
import { ref } from 'vue';
import type { HomeworkEntry } from '../../../shared/api';
import Modal from '../Modal.vue';

const props = defineProps<{ entry?: HomeworkEntry; busy: boolean }>();
const emit = defineEmits<{ close: []; save: [name: string] }>();
const name = ref(props.entry?.name ?? '');
</script>
<template>
  <Modal :title="entry ? '重命名' : '新建作业文件夹'" @close="emit('close')">
    <form class="form-stack" @submit.prevent="emit('save', name)">
      <label>名称<input v-model="name" required maxlength="255" /></label>
      <div class="dialog-actions">
        <span class="spacer" /><button type="button" @click="emit('close')">取消</button
        ><button class="primary" :disabled="!name.trim() || busy">保存名称</button>
      </div>
    </form>
  </Modal>
</template>
