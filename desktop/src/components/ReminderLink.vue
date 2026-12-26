<script setup lang="ts">
import { ref, shallowRef, onMounted, onUnmounted, watch, toRaw } from 'vue';
import { Bell, X } from 'lucide-vue-next';
import {
  isPlanOccurrenceAnchor,
  planEvents,
  planSnapshot,
  type PlanOccurrence,
} from '../../shared/plans';
import type { StudyTask } from '../../shared/model';
import type { ReminderTarget } from '../../shared/reminders';
import { useLibrary } from '../stores/library';
import TaskEditor from './TaskEditor.vue';

const store = useLibrary();
const api = window.teachshelf;
const open = shallowRef<{ task: StudyTask; occurrence?: PlanOccurrence }>();
const pending = shallowRef<ReminderTarget>();
const opening = ref(false);
let unsubscribe: (() => void) | undefined;

watch(
  () => store.workspaceID,
  () => {
    open.value = undefined;
  },
  { flush: 'sync' },
);

async function follow(target: ReminderTarget) {
  // Never discard a draft or stack an editor on top of an existing dialog.
  const workspace = store.workspaceID;
  if (!workspace || opening.value || store.busy || document.querySelector('[role=dialog]')) {
    pending.value = target;
    return;
  }
  opening.value = true;
  pending.value = undefined;
  try {
    const entry = (await api.listLibraries()).find((item) => item.id === target.libraryID);
    if (!entry) throw new Error('这条提醒所属的资料库已从列表移除。');
    if (workspace !== store.workspaceID || store.busy || document.querySelector('[role=dialog]')) {
      pending.value = target;
      return;
    }
    if (entry.root !== store.snapshot?.root) {
      if (!(await store.requestSwitch()) || workspace !== store.workspaceID) return;
      // The change event may arrive before the IPC reply. Validate the new
      // identity explicitly instead of filtering the reply as stale.
      const result = await store.run(
        () => api.switchLibrary(entry.id, workspace),
        '已打开「' + entry.name + '」',
        false,
      );
      if (!result) return;
      store.accept(result);
      if (result.workspaceID !== store.workspaceID) return;
    } else if (!(await store.requestLeave())) return;
    if (entry.root !== store.snapshot?.root) return;
    const task = toRaw(store.state.tasks.find((t) => t.id === target.planID));
    if (!task || task.archivedAt != null || !isPlanOccurrenceAnchor(target.originalDate, task))
      throw new Error('提醒对应的计划已移除、归档或改期。请在计划列表中查看。');
    const effective = planSnapshot(task, target.originalDate);
    if (effective.cancelledAt != null) throw new Error('这次计划已取消。');
    const occurrence = task.repeatRule
      ? planEvents(effective.deadline ?? effective.startsAt, [
          { ...task, showOnCalendar: true },
        ]).find((event) => event.originalDate === target.originalDate)
      : undefined;
    if (task.repeatRule && !occurrence) throw new Error('找不到提醒对应的这次安排。');
    open.value = { task, occurrence };
  } catch (error) {
    store.error = error instanceof Error ? error.message : String(error);
  } finally {
    opening.value = false;
  }
}

onMounted(() => {
  unsubscribe = api.onOpenReminder((target) => void follow(target));
});
onUnmounted(() => unsubscribe?.());
</script>

<template>
  <TaskEditor
    v-if="open"
    :task="open.task"
    :occurrence="open.occurrence"
    @close="open = undefined"
  />
  <div v-if="pending" class="pending-reminder" role="status">
    <button :disabled="opening || !!store.busy" @click="follow(pending)">
      <Bell :size="15" />查看提醒对应的计划
    </button>
    <button class="icon-button" aria-label="忽略本次提醒" @click="pending = undefined">
      <X :size="15" />
    </button>
  </div>
</template>

<style scoped>
.pending-reminder {
  display: flex;
  align-items: center;
  position: fixed;
  right: 22px;
  bottom: 42px;
  z-index: 15;
  border: 1px solid var(--border);
  background: var(--surface);
  padding: 6px;
  border-radius: 10px;
  box-shadow: 0 4px 20px rgb(0 0 0 / 12%);
}
</style>
