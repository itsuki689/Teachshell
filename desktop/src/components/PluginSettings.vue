<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue';
import { ChevronLeft, Download, Puzzle } from 'lucide-vue-next';
import type { PluginPermission, PluginPolicy, PluginView } from '../../shared/plugins';
import PluginCatalog from './plugins/PluginCatalog.vue';
import { useWorkspaceUI } from '../stores/workspace-ui';
import { usePluginWorkbench } from '../stores/plugin-workbench';
import { useLibrary } from '../stores/library';

const PluginDetails = defineAsyncComponent(() => import('./plugins/PluginDetails.vue'));
const ui = useWorkspaceUI(),
  workbench = usePluginWorkbench(),
  api = window.teachshelf,
  store = useLibrary();
const plugins = ref<PluginView[]>([]),
  loading = ref(true),
  savingID = ref('');
const workspace = store.workspaceID;
let active = true,
  sequence = 0,
  unsubscribe: (() => void) | undefined;
const current = () => active && workspace === store.workspaceID;

const root = ref<HTMLElement>();
const back = ref<HTMLButtonElement>();
const query = ref('');
const plugin = computed(() => plugins.value.find((item) => item.manifest.id === ui.pluginDetailID));
let catalogScroll = 0;
function showCatalog() {
  ui.pluginDetailID = undefined;
}
function open(id: string) {
  catalogScroll = root.value?.closest('.settings-scroll')?.scrollTop ?? 0;
  ui.pluginDetailID = id;
}
watch(
  () => plugin.value?.manifest.id,
  (id, previous) => {
    const scroll = root.value?.closest('.settings-scroll');
    if (!scroll || !current()) return;
    if (id) {
      scroll.scrollTop = 0;
      back.value?.focus({ preventScroll: true });
      return;
    }
    showCatalog();
    scroll.scrollTop = catalogScroll;
    const entries = root.value?.querySelectorAll<HTMLButtonElement>('[data-plugin-entry]');
    const entry = Array.from(entries ?? []).find((item) => item.dataset.pluginEntry === previous);
    (entry ?? root.value?.querySelector('input'))?.focus({ preventScroll: true });
  },
  { flush: 'post' },
);

function locked(plugin: PluginView) {
  return (
    !!savingID.value ||
    !!store.busy ||
    plugin.status === 'activating' ||
    plugin.status === 'deactivating'
  );
}

async function refresh(): Promise<boolean> {
  if (!current() || savingID.value) return false;
  const request = ++sequence;
  const isCurrent = () => current() && request === sequence && !savingID.value;
  const value = await store.read(() => api.listPlugins(), '插件状态已更新', isCurrent);
  if (!isCurrent()) return false;
  loading.value = false;
  if (value) plugins.value = value;
  return !!value;
}
defineExpose({ refresh });

onMounted(() => {
  unsubscribe = api.onPluginsChanged(() => {
    // A mutation reads the final state after its IPC settles, coalescing lifecycle events.
    if (!savingID.value) void refresh();
  });
  void refresh();
});
onUnmounted(() => {
  active = false;
  sequence++;
  unsubscribe?.();
  showCatalog();
});

async function save(id: string, action: () => Promise<PluginView[] | null>, label: string) {
  const plugin = plugins.value.find((item) => item.manifest.id === id);
  if (
    !current() ||
    savingID.value ||
    store.busy ||
    (id !== '@install' && (!plugin || locked(plugin)))
  )
    return;
  savingID.value = id;
  sequence++; // A list started before this mutation cannot overwrite its result.
  try {
    const value = await store.run(action, label);
    if (value && current()) plugins.value = value;
    else if (value === null && current()) store.status = '已取消插件操作';
  } finally {
    savingID.value = '';
    // Failures can leave the host safely stopped; always reconcile actual policy and state.
    if (current()) await refresh();
  }
}
async function updatePolicy(id: string, patch: Partial<PluginPolicy>) {
  const plugin = plugins.value.find((item) => item.manifest.id === id);
  if (!plugin || plugin.quarantined) return;
  const policy: PluginPolicy = {
    enabled: plugin.enabled,
    permissions: [...plugin.permissions],
    hosts: [...plugin.hosts],
    ...patch,
  };
  await save(id, () => api.setPluginPolicy(id, policy), '插件设置已保存');
}
async function togglePermission(id: string, permission: PluginPermission, event: Event) {
  const checkbox = event.target as HTMLInputElement;
  const plugin = plugins.value.find((item) => item.manifest.id === id);
  if (!plugin) return;
  const permissions = plugin.permissions.filter((value) => value !== permission);
  if (checkbox.checked) permissions.push(permission);
  await updatePolicy(id, { permissions });
  // Browser checkbox state has already changed even when IPC rejects an unchanged policy.
  if (current())
    checkbox.checked = !!plugins.value
      .find((item) => item.manifest.id === id)
      ?.permissions.includes(permission);
}
async function toggleHost(id: string, host: string, event: Event) {
  const checkbox = event.target as HTMLInputElement;
  const plugin = plugins.value.find((item) => item.manifest.id === id);
  if (!plugin) return;
  const hosts = plugin.hosts.filter((value) => value !== host);
  if (checkbox.checked) hosts.push(host);
  await updatePolicy(id, { hosts });
  if (current())
    checkbox.checked = !!plugins.value
      .find((item) => item.manifest.id === id)
      ?.hosts.includes(host);
}
</script>

<template>
  <section ref="root" class="settings-section plugin-settings" aria-label="插件管理">
    <component
      :is="plugin ? 'article' : 'div'"
      :data-plugin-id="plugin?.manifest.id"
      :data-quarantined="plugin?.quarantined || undefined"
      :aria-label="plugin?.manifest.name"
      :aria-busy="!!savingID || loading"
    >
      <header class="plugin-toolbar">
        <button
          v-if="plugin"
          ref="back"
          class="back-button"
          aria-label="返回插件列表"
          @click="showCatalog"
        >
          <ChevronLeft :size="17" />全部插件
        </button>
        <h2 v-else><Puzzle :size="19" />插件</h2>
        <button
          v-if="!plugin && Object.keys(workbench.choices).length"
          :disabled="!!savingID || !!store.busy"
          @click="workbench.clear()"
        >
          恢复默认工作台
        </button>
        <button
          :disabled="!!savingID || !!store.busy || loading"
          title="选择本地 .teachshell-plugin 签名包"
          @click="save('@install', () => api.installPlugin(), '插件安装已完成')"
        >
          <Download :size="15" />{{ savingID === '@install' ? '正在处理插件…' : '安装或更新插件…' }}
        </button>
      </header>
      <p v-if="loading" class="muted" role="status">正在读取插件…</p>
      <div v-else-if="!plugins.length" class="settings-card">
        <p class="muted">暂时没有可用插件。</p>
        <button :disabled="!!store.busy" @click="refresh">重新读取插件</button>
      </div>
      <PluginDetails
        v-else-if="plugin"
        :key="plugin.manifest.id"
        :plugin="plugin"
        :locked="locked(plugin)"
        :saving="savingID === plugin.manifest.id"
        @enable="(id, enabled) => updatePolicy(id, { enabled })"
        @permission="togglePermission"
        @host="toggleHost"
        @retry="(id) => save(id, () => api.retryPlugin(id), '插件已重新启动')"
        @rollback="(id) => save(id, () => api.rollbackPlugin(id), '插件已回滚')"
        @uninstall="(id) => save(id, () => api.uninstallPlugin(id), '插件已卸载')"
      />
      <PluginCatalog v-else v-model:query="query" :plugins="plugins" @open="open" />
    </component>
  </section>
</template>

<style scoped>
.plugin-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 16px;
}
.plugin-toolbar > :first-child {
  margin-right: auto;
}
.plugin-toolbar h2 {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 16px;
}
.plugin-toolbar h2 svg {
  color: var(--accent);
}
.plugin-toolbar button {
  font-size: 12px;
}
.plugin-toolbar .back-button {
  margin-left: -6px;
  border: none;
  padding-inline: 5px 9px;
  gap: 3px;
  color: var(--accent);
  font-size: 13px;
  font-weight: 500;
  background: transparent;
}
.back-button:hover:not(:disabled) {
  background: var(--surface-hover);
}
</style>
