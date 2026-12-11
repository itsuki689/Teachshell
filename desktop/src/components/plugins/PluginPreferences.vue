<script setup lang="ts">
import { ref, watch } from 'vue';
import {
  pluginPermissionLabels,
  type PluginPermission,
  type PluginView,
} from '../../../shared/plugins';
import PluginShortcutOptions from './PluginShortcutOptions.vue';
import PluginWorkbenchChoices from './PluginWorkbenchChoices.vue';
import WebsiteLoginSettings from '../WebsiteLoginSettings.vue';
import { useLibrary } from '../../stores/library';

const props = defineProps<{ plugin: PluginView; locked: boolean }>();
const emit = defineEmits<{
  permission: [permission: PluginPermission, event: Event];
  host: [host: string, event: Event];
}>();
const store = useLibrary();
const canRememberLogin = ref(false);
watch(
  () => props.plugin,
  async (plugin, _, onCleanup) => {
    if (
      plugin.source !== 'builtin' ||
      !plugin.enabled ||
      !plugin.permissions.includes('website.open')
    ) {
      canRememberLogin.value = false;
      return;
    }
    let current = true;
    onCleanup(() => {
      current = false;
    });
    const adapters = await store.read(
      () => window.teachshelf.listWebsiteAdapters(),
      '教学网站已就绪',
      () => current,
    );
    if (current)
      canRememberLogin.value = !!adapters?.find((item) => item.id === plugin.manifest.id)
        ?.canRememberLogin;
  },
  { immediate: true },
);
</script>

<template>
  <div class="preferences">
    <PluginShortcutOptions
      v-if="plugin.manifest.navigation?.target === 'plugin-settings'"
      :plugin="plugin"
      :locked="locked"
    />
    <PluginWorkbenchChoices :plugin="plugin" :locked="locked" />
    <WebsiteLoginSettings v-if="canRememberLogin" />
    <fieldset class="plugin-permissions" :disabled="locked">
      <legend>允许的操作</legend>
      <label v-for="permission in plugin.manifest.permissions" :key="permission">
        <input
          type="checkbox"
          :checked="plugin.permissions.includes(permission)"
          :aria-label="pluginPermissionLabels[permission]"
          :data-permission="permission"
          @change="emit('permission', permission, $event)"
        />
        <span>{{ pluginPermissionLabels[permission] }}</span>
      </label>
      <p v-if="!plugin.manifest.permissions.length" class="field-note">
        此插件未请求额外操作权限。
      </p>
    </fieldset>
    <fieldset
      v-if="plugin.manifest.allowedHosts.length"
      class="plugin-permissions"
      :disabled="locked"
    >
      <legend>允许访问的网站</legend>
      <label v-for="host in plugin.manifest.allowedHosts" :key="host">
        <input
          type="checkbox"
          :checked="plugin.hosts.includes(host)"
          :aria-label="'允许访问 ' + host"
          :data-host="host"
          @change="emit('host', host, $event)"
        />
        <span>{{ host }}</span>
      </label>
    </fieldset>
  </div>
  <p
    v-if="plugin.manifest.permissions.length || plugin.manifest.allowedHosts.length"
    class="field-note"
  >
    重新启用时会沿用当前授权，不会恢复已撤销的权限。
  </p>
</template>

<style scoped>
.preferences {
  display: grid;
  gap: 18px;
  grid-template-columns: minmax(0, 1fr);
}
.plugin-permissions {
  margin: 0;
  min-width: 0;
  border: 0;
  padding: 0;
}
.plugin-permissions legend {
  font-weight: 600;
  padding: 0;
  margin-bottom: 6px;
}
.plugin-permissions label {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 36px;
  padding: 8px 12px;
  border: 1px solid var(--border);
}
.plugin-permissions label:first-of-type {
  border-radius: 10px 10px 0 0;
}
.plugin-permissions label + label {
  border-top: none;
}
.plugin-permissions label:last-of-type {
  border-bottom-left-radius: 10px;
  border-bottom-right-radius: 10px;
}
.plugin-permissions label:hover {
  background: var(--surface);
}
.plugin-permissions input {
  flex: none;
  margin: 0;
}
.plugin-permissions label span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.plugin-permissions:disabled {
  opacity: 0.65;
}
.field-note {
  margin: 10px 0 0;
  font-size: 12px;
}
</style>
