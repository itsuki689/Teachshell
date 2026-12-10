<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { Download, Puzzle, RefreshCw, RotateCcw, Trash2 } from 'lucide-vue-next';
import type { PluginPermission, PluginPolicy, PluginView } from '../../shared/plugins';
import { pluginPermissionLabels as permissionTitles } from '../../shared/plugins';
import PluginWorkbenchChoices from './plugins/PluginWorkbenchChoices.vue';
import { usePluginWorkbench } from '../stores/plugin-workbench';
import { useLibrary } from '../stores/library';

const workbench = usePluginWorkbench(),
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

const statusTitles: Record<PluginView['status'], string> = {
  disabled: '已停用',
  inactive: '已启用，使用时启动',
  activating: '正在启动…',
  active: '运行中',
  deactivating: '正在停止…',
  error: '需要检查',
};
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
  <section class="settings-section plugin-settings" aria-label="插件管理">
    <h2><Puzzle :size="19" />插件</h2>
    <p class="field-note plugin-intro">
      管理当前资料库的插件。权限更改立即保存；停用或撤销权限不会删除已有课程和资料。
    </p>
    <div class="setting-actions plugin-install">
      <button
        :disabled="!!savingID || !!store.busy || loading"
        @click="save('@install', () => api.installPlugin(), '插件安装已完成')"
      >
        <Download :size="15" />{{ savingID === '@install' ? '正在处理插件…' : '安装或更新插件…' }}
      </button>
      <span class="field-note">选择本地 .teachshell-plugin 文件；新插件默认停用且未授权。</span>
    </div>
    <button v-if="Object.keys(workbench.choices).length" @click="workbench.clear()">
      恢复默认工作台
    </button>
    <p v-if="loading" class="muted" role="status">正在读取插件…</p>
    <div v-else-if="!plugins.length" class="settings-card">
      <p class="muted">暂时没有可用插件。</p>
      <button :disabled="!!store.busy" @click="refresh">重新读取插件</button>
    </div>
    <article
      v-for="plugin in plugins"
      :key="plugin.manifest.id"
      class="settings-card plugin-card"
      :data-plugin-id="plugin.manifest.id"
      :data-quarantined="plugin.quarantined || undefined"
      :aria-label="plugin.manifest.name"
      :aria-busy="savingID === plugin.manifest.id"
    >
      <div class="setting-row plugin-heading">
        <div>
          <strong>{{ plugin.manifest.name }}</strong>
          <p>{{ plugin.manifest.description }}</p>
          <p class="plugin-version">
            版本 {{ plugin.manifest.version }} · API v{{ plugin.manifest.apiVersion }} ·
            {{ plugin.source === 'external' ? '第三方插件' : '内置插件' }}
          </p>
        </div>
        <button
          :disabled="locked(plugin) || plugin.quarantined"
          :aria-label="(plugin.enabled ? '停用' : '启用') + plugin.manifest.name"
          @click="updatePolicy(plugin.manifest.id, { enabled: !plugin.enabled })"
        >
          {{ plugin.enabled ? '停用' : '启用' }}
        </button>
      </div>
      <p class="plugin-status" role="status" :class="{ 'danger-text': plugin.status === 'error' }">
        {{
          savingID === plugin.manifest.id
            ? '正在处理插件…'
            : plugin.quarantined
              ? '包校验失败，已隔离'
              : statusTitles[plugin.status]
        }}
      </p>
      <div v-if="plugin.error" class="warning-banner plugin-error" role="alert">
        {{ plugin.error }}
      </div>
      <div v-if="plugin.source === 'external'" class="plugin-publisher">
        <p v-if="plugin.publisher">发布者：{{ plugin.publisher.name }}</p>
        <p v-if="plugin.publisher" class="field-note">
          签名指纹 <code>{{ plugin.publisher.fingerprint }}</code>
        </p>
        <p class="field-note">
          第三方插件在隔离环境运行。<template
            v-if="plugin.manifest.permissions.includes('timetable.read')"
            >授权读取课表后，可获取当前学校页面的快照。</template
          >
          <template v-if="plugin.manifest.actions?.length"
            >运行菜单操作时，仅共享所选条目的基本信息。</template
          >
        </p>
        <ul v-if="plugin.manifest.actions?.length" aria-label="可授权的插件操作">
          <li v-for="action in plugin.manifest.actions" :key="action.id">
            {{ action.target === 'materials' ? '资料' : '计划' }}右键菜单 · {{ action.title }}
          </li>
        </ul>
      </div>
      <PluginWorkbenchChoices :plugin="plugin" :locked="locked(plugin)" />
      <fieldset class="plugin-permissions" :disabled="locked(plugin) || plugin.quarantined">
        <legend>允许的操作</legend>
        <label v-for="permission in plugin.manifest.permissions" :key="permission">
          <input
            type="checkbox"
            :checked="plugin.permissions.includes(permission)"
            :aria-label="permissionTitles[permission]"
            :data-permission="permission"
            @change="togglePermission(plugin.manifest.id, permission, $event)"
          />
          <span>{{ permissionTitles[permission] }}</span>
        </label>
        <p v-if="!plugin.manifest.permissions.length" class="field-note">
          此插件未请求额外操作权限。
        </p>
      </fieldset>
      <fieldset
        v-if="plugin.manifest.allowedHosts.length"
        class="plugin-permissions plugin-hosts"
        :disabled="locked(plugin) || plugin.quarantined"
      >
        <legend>允许访问的网站</legend>
        <label v-for="host in plugin.manifest.allowedHosts" :key="host">
          <input
            type="checkbox"
            :checked="plugin.hosts.includes(host)"
            :aria-label="'允许访问 ' + host"
            :data-host="host"
            @change="toggleHost(plugin.manifest.id, host, $event)"
          />
          <span>{{ host }}</span>
        </label>
      </fieldset>
      <p class="field-note plugin-policy-note">重新启用时会沿用当前授权，不会恢复已撤销的权限。</p>
      <div
        v-if="plugin.source === 'external' || (plugin.status === 'error' && plugin.enabled)"
        class="setting-actions plugin-management"
      >
        <button
          v-if="
            !plugin.quarantined &&
            plugin.enabled &&
            (plugin.status === 'error' ||
              (plugin.source === 'external' && plugin.status === 'inactive'))
          "
          :disabled="locked(plugin)"
          :aria-label="(plugin.status === 'error' ? '重试启动' : '启动') + plugin.manifest.name"
          @click="
            save(plugin.manifest.id, () => api.retryPlugin(plugin.manifest.id), '插件已重新启动')
          "
        >
          <RefreshCw :size="15" />{{ plugin.status === 'error' ? '重试启动' : '启动插件' }}
        </button>
        <button
          v-if="plugin.source === 'external' && plugin.canRollback && !plugin.quarantined"
          :disabled="locked(plugin)"
          :aria-label="'回滚' + plugin.manifest.name"
          @click="
            save(plugin.manifest.id, () => api.rollbackPlugin(plugin.manifest.id), '插件已回滚')
          "
        >
          <RotateCcw :size="15" />回滚上一版本…
        </button>
        <button
          v-if="plugin.source === 'external'"
          :disabled="locked(plugin)"
          :aria-label="'卸载' + plugin.manifest.name"
          @click="
            save(plugin.manifest.id, () => api.uninstallPlugin(plugin.manifest.id), '插件已卸载')
          "
        >
          <Trash2 :size="15" />卸载…
        </button>
      </div>
      <p v-if="plugin.source === 'external'" class="field-note plugin-policy-note">
        卸载会保留插件私有数据，重新安装后仍需授权。
      </p>
    </article>
  </section>
</template>

<style scoped>
.plugin-intro {
  margin: 0 0 16px;
}
.plugin-install {
  margin-bottom: 16px;
  flex-wrap: wrap;
}
.plugin-install .field-note {
  margin: 0;
}
.plugin-card + .plugin-card {
  margin-top: 16px;
}
.plugin-heading {
  align-items: flex-start;
}
.plugin-heading > button {
  flex-shrink: 0;
}
.plugin-version {
  font-size: 12px;
}
.plugin-status {
  margin: 8px 0 14px;
  font-size: 12px;
  color: var(--muted);
}
.plugin-status.danger-text {
  color: var(--danger);
}
.plugin-error {
  margin-bottom: 14px;
  overflow-wrap: anywhere;
}
.plugin-publisher {
  margin-bottom: 16px;
}
.plugin-publisher p {
  margin: 0 0 8px;
}
.plugin-publisher code {
  display: block;
  margin-top: 4px;
  overflow-wrap: anywhere;
}
.plugin-management {
  margin-top: 14px;
  flex-wrap: wrap;
}
.plugin-permissions {
  border: 0;
  border-top: 1px solid var(--border);
  padding: 12px 0 4px;
  margin: 0;
  min-width: 0;
}
.plugin-permissions legend {
  padding: 0 8px 0 0;
  font-weight: 600;
  font-size: 12px;
}
.plugin-permissions label {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 9px;
  margin: 0 0 10px;
  font-size: 13px;
}
.plugin-permissions input {
  flex-shrink: 0;
  width: auto;
  margin: 0;
}
.plugin-permissions label span {
  overflow-wrap: anywhere;
  min-width: 0;
}
.plugin-permissions:disabled {
  opacity: 0.65;
}
.plugin-policy-note {
  margin-bottom: 0;
}
</style>
