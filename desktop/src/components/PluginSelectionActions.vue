<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { pluginActionLimits, type PluginActionTarget } from '../../plugin-sdk/contracts';
import type { PluginActionChoice, PluginActionRequest } from '../../shared/plugin-actions';
import { useLibrary } from '../stores/library';
import Modal from './Modal.vue';

const props = defineProps<{ target: PluginActionTarget; ids: string[] }>();
const api = window.teachshelf,
  store = useLibrary();
const actions = shallowRef<PluginActionChoice[]>([]);
const selection = shallowRef<Pick<PluginActionRequest, 'ids' | 'guard'>>();
const chosen = shallowRef<PluginActionChoice>();
const pending = ref(false),
  result = ref(''),
  error = ref('');
let sequence = 0;
let unsubscribe: (() => void) | undefined;
function close() {
  selection.value = undefined;
  chosen.value = undefined;
  pending.value = false;
  result.value = '';
  error.value = '';
}
async function refresh() {
  const request = ++sequence;
  try {
    const available = await api.listPluginActions(props.target);
    if (sequence !== request) return;
    const previous = chosen.value;
    if (
      !available.length ||
      (previous &&
        !available.some(
          (a) =>
            a.pluginID === previous.pluginID &&
            a.id === previous.id &&
            a.packageDigest === previous.packageDigest,
        ))
    )
      close();
    actions.value = available;
  } catch {
    if (sequence === request) {
      actions.value = [];
      close();
    }
  }
}
watch(
  () => store.workspaceID,
  () => {
    close();
    actions.value = [];
    void refresh();
  },
);
watch(
  () => store.snapshot?.revision,
  (revision) => {
    if (selection.value && revision !== selection.value.guard.revision) close();
  },
);
onMounted(() => {
  unsubscribe = api.onPluginsChanged(() => void refresh());
  void refresh();
});
onBeforeUnmount(() => {
  sequence++;
  unsubscribe?.();
  close();
});
function open() {
  const snapshot = store.snapshot;
  if (
    !snapshot ||
    !actions.value.length ||
    !props.ids.length ||
    props.ids.length > pluginActionLimits.selection
  )
    return;
  close();
  selection.value = {
    ids: [...props.ids],
    guard: { root: snapshot.root, revision: snapshot.revision, workspaceID: snapshot.workspaceID },
  };
}
async function run(action: PluginActionChoice) {
  const current = selection.value;
  if (!current || pending.value) return;
  chosen.value = action;
  result.value = error.value = '';
  pending.value = true;
  try {
    const text = await api.runPluginAction({
      ...current,
      pluginID: action.pluginID,
      packageDigest: action.packageDigest,
      actionID: action.id,
      target: props.target,
    });
    if (selection.value === current) result.value = text;
  } catch (cause) {
    if (selection.value === current)
      error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (selection.value === current) pending.value = false;
  }
}
</script>
<template>
  <slot :available="actions.length > 0" :open="open" />
  <Teleport to="body">
    <Modal v-if="selection" title="插件操作" @close="close">
      <div class="form-stack">
        <p class="field-note">
          已选择 {{ selection.ids.length }}
          {{
            target === 'materials' ? '份资料' : '项计划'
          }}。运行操作将向对应插件提供这些条目的基本信息。
        </p>
        <div class="plugin-action-list">
          <button
            v-for="action in actions"
            :key="action.pluginID + '/' + action.id"
            type="button"
            :disabled="pending"
            @click="run(action)"
          >
            <span>{{ action.title }}</span
            ><small class="muted">{{ action.pluginName }}</small>
          </button>
        </div>
        <p v-if="pending" role="status">正在运行{{ chosen?.title }}…</p>
        <p v-if="error" class="warning-banner" role="alert">{{ error }}</p>
        <label v-if="result" class="plugin-action-output">
          {{ chosen?.title }} · 操作结果
          <textarea readonly rows="6" :value="result" aria-label="操作结果" />
        </label>
      </div>
    </Modal>
  </Teleport>
</template>
<style scoped>
.plugin-action-list,
.plugin-action-output {
  display: grid;
  gap: 8px;
}
.plugin-action-list button {
  justify-content: space-between;
  gap: 12px;
  text-align: left;
}
.plugin-action-list span,
.plugin-action-list small {
  overflow-wrap: anywhere;
}
.plugin-action-output textarea {
  width: 100%;
  resize: vertical;
  user-select: text;
}
</style>
