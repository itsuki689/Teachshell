<script setup lang="ts">
import { ref } from 'vue';
import { RefreshCw, RotateCcw, Trash2 } from 'lucide-vue-next';
import type { PluginPermission, PluginView } from '../../../shared/plugins';
import PluginIcon from './PluginIcon.vue';
import PluginPreferences from './PluginPreferences.vue';

defineProps<{ plugin: PluginView; locked: boolean; saving: boolean }>();
const emit = defineEmits<{
  enable: [id: string, enabled: boolean];
  permission: [id: string, permission: PluginPermission, event: Event];
  host: [id: string, host: string, event: Event];
  retry: [id: string];
  rollback: [id: string];
  uninstall: [id: string];
}>();
const statusTitles: Record<PluginView['status'], string> = {
  disabled: '已停用',
  inactive: '已启用，使用时启动',
  activating: '正在启动…',
  active: '运行中',
  deactivating: '正在停止…',
  error: '需要检查',
};
const tabs = ['详情', '设置'];
const active = ref(0);
function switchTab(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  active.value = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - active.value;
  (event.currentTarget as HTMLElement).querySelectorAll('button')[active.value]?.focus();
}
</script>

<template>
  <div class="plugin-heading">
    <PluginIcon :plugin="plugin" />
    <div class="identity">
      <h2>{{ plugin.manifest.name }}</h2>
      <div class="byline">
        <span>{{
          plugin.publisher?.name ?? (plugin.source === 'external' ? '第三方插件' : '内置插件')
        }}</span>
        <span>v{{ plugin.manifest.version }}</span>
        <span
          class="plugin-status"
          role="status"
          :class="{ 'danger-text': plugin.status === 'error' || plugin.quarantined }"
        >
          {{
            saving
              ? '正在处理插件…'
              : plugin.quarantined
                ? '包校验失败，已隔离'
                : statusTitles[plugin.status]
          }}
        </span>
      </div>
    </div>
    <button
      :disabled="locked || plugin.quarantined"
      :class="{ primary: !plugin.enabled }"
      :aria-label="(plugin.enabled ? '停用' : '启用') + plugin.manifest.name"
      @click="emit('enable', plugin.manifest.id, !plugin.enabled)"
    >
      {{ plugin.enabled ? '停用' : '启用' }}
    </button>
  </div>
  <div v-if="plugin.error" class="warning-banner plugin-error" role="alert">{{ plugin.error }}</div>
  <div class="detail-tabs" role="tablist" aria-label="插件信息" @keydown="switchTab">
    <button
      v-for="(tab, index) in tabs"
      :id="'plugin-tab-' + index"
      :key="tab"
      role="tab"
      :tabindex="active === index ? 0 : -1"
      :aria-selected="active === index"
      :aria-controls="'plugin-panel-' + index"
      @click="active = index"
    >
      {{ tab }}
    </button>
  </div>
  <section
    id="plugin-panel-0"
    :hidden="active !== 0"
    role="tabpanel"
    aria-labelledby="plugin-tab-0"
  >
    <p class="description">{{ plugin.manifest.description }}</p>
    <ul v-if="plugin.manifest.actions?.length" aria-label="可授权的插件操作">
      <li v-for="action in plugin.manifest.actions" :key="action.id">
        {{ action.target === 'materials' ? '资料' : '计划' }}右键菜单 · {{ action.title }}
      </li>
    </ul>
    <dl>
      <dt>标识符</dt>
      <dd>
        <code>{{ plugin.manifest.id }}</code>
      </dd>
      <dt>来源</dt>
      <dd>{{ plugin.source === 'external' ? '第三方签名包' : 'Teachshell 内置' }}</dd>
      <dt>接口版本</dt>
      <dd>API v{{ plugin.manifest.apiVersion }}</dd>
      <template v-if="plugin.publisher">
        <dt>签名指纹</dt>
        <dd>
          <code>{{ plugin.publisher.fingerprint }}</code>
        </dd>
      </template>
    </dl>
    <p v-if="plugin.source === 'external'" class="field-note">
      第三方插件在隔离环境运行。<template
        v-if="plugin.manifest.permissions.includes('timetable.read')"
        >授权读取课表后，可获取当前学校页面的快照。</template
      >
      <template v-if="plugin.manifest.actions?.length"
        >运行菜单操作时，仅共享所选条目的基本信息。</template
      >
    </p>
    <div
      v-if="plugin.source === 'external' || (plugin.status === 'error' && plugin.enabled)"
      class="setting-actions"
    >
      <button
        v-if="
          !plugin.quarantined &&
          plugin.enabled &&
          (plugin.status === 'error' ||
            (plugin.source === 'external' && plugin.status === 'inactive'))
        "
        :disabled="locked"
        :aria-label="(plugin.status === 'error' ? '重试启动' : '启动') + plugin.manifest.name"
        @click="emit('retry', plugin.manifest.id)"
      >
        <RefreshCw :size="15" />{{ plugin.status === 'error' ? '重试启动' : '启动插件' }}
      </button>
      <button
        v-if="plugin.source === 'external' && plugin.canRollback && !plugin.quarantined"
        :disabled="locked"
        :aria-label="'回滚' + plugin.manifest.name"
        @click="emit('rollback', plugin.manifest.id)"
      >
        <RotateCcw :size="15" />回滚上一版本…
      </button>
      <button
        v-if="plugin.source === 'external'"
        class="danger-text"
        :disabled="locked"
        :aria-label="'卸载' + plugin.manifest.name"
        @click="emit('uninstall', plugin.manifest.id)"
      >
        <Trash2 :size="15" />卸载…
      </button>
    </div>
    <p v-if="plugin.source === 'external'" class="field-note">
      卸载会保留插件私有数据，重新安装后仍需授权。
    </p>
  </section>
  <section
    id="plugin-panel-1"
    :hidden="active !== 1"
    role="tabpanel"
    aria-labelledby="plugin-tab-1"
  >
    <PluginPreferences
      v-if="active === 1"
      :plugin="plugin"
      :locked="locked || !!plugin.quarantined"
      @permission="(permission, event) => emit('permission', plugin.manifest.id, permission, event)"
      @host="(host, event) => emit('host', plugin.manifest.id, host, event)"
    />
  </section>
</template>

<style scoped>
.plugin-heading {
  --plugin-icon-size: 58px;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 5px 0;
}
.identity {
  flex: 1;
  min-width: 0;
}
.identity h2 {
  font-size: 19px;
  margin: 0 0 6px;
}
.byline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 14px;
  color: var(--muted);
  font-size: 12px;
}
.plugin-error {
  margin-top: 12px;
}
.plugin-error,
.identity,
[role='tabpanel'] {
  overflow-wrap: anywhere;
}
.detail-tabs {
  display: flex;
  gap: 21px;
  margin: 14px 0 20px;
  border-bottom: 1px solid var(--border);
}
.detail-tabs button {
  border: 0;
  border-radius: 0;
  border-bottom: 2px solid transparent;
  padding: 9px 4px;
  color: var(--muted);
  background: transparent;
}
.detail-tabs button[aria-selected='true'] {
  color: var(--accent);
  font-weight: 600;
  border-bottom-color: currentColor;
}
.description,
li {
  line-height: 1.7;
  user-select: text;
}
.description {
  font-size: 14px;
  margin: 0;
}
dl {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 10px 24px;
  font-size: 12px;
  line-height: 1.6;
  padding: 16px 18px;
  margin: 16px 0 10px;
  border: 1px solid var(--border);
  border-radius: 11px;
}
dt {
  color: var(--muted);
}
dd {
  margin: 0;
  user-select: text;
}
code {
  font-family: ui-monospace, monospace;
}
.field-note {
  margin: 0;
  font-size: 12px;
  display: block;
}
</style>
