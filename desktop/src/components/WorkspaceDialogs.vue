<script setup lang="ts">
import type { WorkspaceDialog } from '../composables/useWorkspaceActions';
import { useLibrary } from '../stores/library';
import { useLibraryCatalog } from '../stores/library-catalog';
import CourseEditor from './CourseEditor.vue';
import ImportDialog from './ImportDialog.vue';
import LibraryDialog from './LibraryDialog.vue';
import Modal from './Modal.vue';
import TaskEditor from './TaskEditor.vue';
import WebsiteDialog from './WebsiteDialog.vue';

const dialog = defineModel<WorkspaceDialog>();
const store = useLibrary();
const catalog = useLibraryCatalog();
</script>

<template>
  <CourseEditor
    v-if="dialog?.kind === 'course'"
    :course="dialog.course"
    @close="dialog = undefined"
  />
  <ImportDialog v-else-if="dialog?.kind === 'import'" @close="dialog = undefined" />
  <TaskEditor
    v-else-if="dialog?.kind === 'task'"
    :task="dialog.task"
    :initial-date="dialog.initialDate"
    :initial-preset="dialog.initialDate ? 'timed' : undefined"
    :initial-course-i-d="dialog.initialCourseID"
    @close="dialog = undefined"
  />
  <WebsiteDialog
    v-else-if="dialog?.kind === 'website'"
    :initial-kind="dialog.initialKind"
    @close="dialog = undefined"
  />
  <LibraryDialog v-if="catalog.visible" />
  <Modal
    v-if="store.confirmRequest"
    :title="store.confirmRequest.title"
    @close="store.decide(false)"
  >
    <p class="confirm-detail">{{ store.confirmRequest.detail }}</p>
    <div class="dialog-actions">
      <span class="spacer" />
      <button data-initial-focus @click="store.decide(false)">取消</button>
      <button
        :class="store.confirmRequest.destructive ? 'destructive' : 'primary'"
        @click="store.decide(true)"
      >
        {{ store.confirmRequest.action }}
      </button>
    </div>
  </Modal>
</template>

<style scoped>
button.destructive {
  background: var(--danger);
  border-color: var(--danger);
  color: var(--bg);
}
button.destructive:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 88%, var(--text));
}
</style>
