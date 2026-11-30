<script setup lang="ts">
import { computed, ref, toRaw } from 'vue';
import { ListChecks } from 'lucide-vue-next';
import { useLibrary } from '../stores/library';
import { readPlan } from '../../shared/plans';
import type { StudyTask } from '../../shared/model';
import Modal from './Modal.vue';
import TaskEditor from './TaskEditor.vue';
const props = defineProps<{ courseId: string }>();
const emit = defineEmits<{ close: [] }>();
const store = useLibrary();
const editing = ref<StudyTask>();
const tasks = computed(() =>
  store.state.tasks.filter((task) => {
    const plan = readPlan(toRaw(task));
    return (
      plan.courseID === props.courseId &&
      plan.completionRequired &&
      plan.completedAt == null &&
      plan.archivedAt == null &&
      plan.cancelledAt == null
    );
  }),
);
</script>
<template>
  <Modal title="课程待完成计划" :width="560" @close="emit('close')">
    <div class="course-plans">
      <p v-if="!tasks.length" class="muted">这门课程暂时没有待完成计划。</p>
      <button v-for="task in tasks" :key="task.id" @click="editing = task">
        <ListChecks :size="18" /><span
          ><strong>{{ task.title }}</strong
          ><small>{{ task.content || task.kind }}</small></span
        >
      </button>
    </div>
  </Modal>
  <TaskEditor v-if="editing" :task="editing" @close="editing = undefined" />
</template>
<style scoped>
.course-plans {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.course-plans > button {
  min-height: 60px;
  text-align: left;
  justify-content: flex-start;
  gap: 12px;
}
.course-plans span {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
}
.course-plans small {
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
