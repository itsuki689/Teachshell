<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { RefreshCw, Download, FolderOpen, ShieldCheck } from 'lucide-vue-next';
import type { AppUpdate, DataUpgradeStatus } from '../../shared/update';
const api = window.teachshelf;
const update = ref<AppUpdate>(),
  data = ref<DataUpgradeStatus>();
const checking = ref(false),
  downloading = ref(false),
  error = ref(''),
  message = ref('');
let active = true;
onUnmounted(() => {
  active = false;
});
onMounted(async () => {
  try {
    const status = await api.dataUpgradeStatus();
    if (active) data.value = status;
  } catch (e) {
    if (active) error.value = String(e);
  }
});
async function check() {
  if (checking.value || downloading.value) return;
  checking.value = true;
  error.value = '';
  update.value = undefined;
  message.value = '';
  try {
    const result = await api.checkAppUpdate();
    if (active) update.value = result;
  } catch (e) {
    if (active) error.value = String(e);
  } finally {
    if (active) checking.value = false;
  }
}
async function download() {
  if (checking.value || downloading.value) return;
  downloading.value = true;
  error.value = '';
  message.value = '';
  try {
    const result = await api.downloadAppUpdate();
    if (active && result)
      message.value = `已打开 ${result.fileName} 下载。升级备份：${result.backupPath}`;
  } catch (e) {
    if (active) error.value = String(e);
  } finally {
    if (active) downloading.value = false;
  }
}
async function reveal() {
  try {
    await api.revealUpgradeBackup();
  } catch (e) {
    if (active) error.value = String(e);
  }
}
</script>
<template>
  <div class="settings-card app-updates" aria-label="应用更新与数据保留">
    <div class="setting-row">
      <div>
        <strong>应用更新</strong>
        <p>手动检查 GitHub 正式发行版；日常离线使用不受影响。</p>
      </div>
      <button @click="check" :disabled="checking || downloading" :aria-busy="checking">
        <RefreshCw :size="16" :class="{ spinning: checking }" />{{
          checking ? '正在检查…' : '检查新版本'
        }}
      </button>
    </div>
    <div v-if="update" class="update-result" role="status">
      <strong>{{
        update.available
          ? `发现新版本 ${update.latestVersion}`
          : `当前 ${update.currentVersion} 已是最新版本`
      }}</strong>
      <p v-if="update.available && update.downloadURL">
        {{ update.fileName }} · {{ ((update.size ?? 0) / 1024 / 1024).toFixed(1) }} MB
      </p>
      <p v-if="!update.downloadURL">此平台暂无对应安装包。</p>
      <button
        v-if="update.available && update.downloadURL"
        class="primary"
        @click="download"
        :disabled="downloading"
      >
        <Download :size="16" />{{ downloading ? '正在准备升级备份…' : '备份并下载安装包' }}
      </button>
      <p class="field-note">
        Windows：运行安装器替换旧版；macOS：退出后将新版 Teachshell
        拖入“应用程序”并替换。不要删除资料目录。
      </p>
    </div>
    <div v-if="data" class="update-result">
      <strong><ShieldCheck :size="15" />旧版数据保留</strong>
      <p>
        {{
          data.state === 'new'
            ? '本次创建独立资料库。'
            : data.state === 'upgraded'
              ? '已识别旧版资料并保存升级前副本，继续使用原资料库。'
              : '已沿用原资料库，课程、资料、计划和聊天记录保持原位置。'
        }}
      </p>
      <p v-if="data.previousVersion">之前使用版本：{{ data.previousVersion }}</p>
      <p class="path-text">{{ data.libraryPath }}</p>
      <button v-if="data.backupPath" @click="reveal"><FolderOpen :size="16" />查看升级备份</button>
      <p class="field-note">
        应用与数据分开保存；外部引用、挂载文件和系统钥匙串不在副本内。原生课屿始终独立保留。
      </p>
    </div>
    <p v-if="message" class="path-text" role="status">{{ message }}</p>
    <p v-if="error" class="warning-banner" role="alert">{{ error }}</p>
  </div>
</template>
<style scoped>
.update-result {
  padding: 16px 0 0;
  border-top: 1px solid var(--border);
  margin-top: 16px;
}
.update-result strong {
  display: flex;
  align-items: center;
  gap: 6px;
}
.update-result p {
  margin: 8px 0;
}
.app-updates {
  margin-top: 16px;
}
</style>
