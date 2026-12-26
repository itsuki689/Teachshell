<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { Download, ExternalLink, FileSearch, Globe } from 'lucide-vue-next';
import type { WebsiteResult } from '../../shared/api';
import type { WebsiteAdapterInfo, WebsiteKind } from '../../shared/website';
import { useLibrary } from '../stores/library';
import Modal from './Modal.vue';
import WebsiteLoginSettings from './WebsiteLoginSettings.vue';
const props = defineProps<{ initialKind?: WebsiteKind }>();
const emit = defineEmits<{ close: [] }>();
const api = window.teachshelf,
  store = useLibrary();
const adapters = ref<WebsiteAdapterInfo[]>([]),
  adapterID = ref(''),
  adapter = computed(() => adapters.value.find((item) => item.id === adapterID.value)),
  loading = ref(true),
  url = ref('');
const result = ref<WebsiteResult>();
const observedRevision = ref('');
const stale = computed(() => !!result.value && observedRevision.value !== store.snapshot?.revision);
const pretty = computed(() => JSON.stringify(result.value?.data, null, 2));
let active = true,
  generation = 0;
let adapterRead = 0;
let releasePlugins: (() => void) | undefined;
onUnmounted(() => {
  active = false;
  generation++;
  releasePlugins?.();
});
watch(
  () => store.workspaceID,
  () => {
    generation++;
    emit('close');
  },
);
watch(
  adapterID,
  () => {
    generation++;
    url.value = adapter.value?.entryURL ?? '';
    result.value = undefined;
  },
  { flush: 'sync' },
);
function requestContext() {
  const request = ++generation,
    workspace = store.workspaceID;
  return () => active && request === generation && workspace === store.workspaceID;
}
async function loadAdapters(initial = false) {
  const read = ++adapterRead,
    workspace = store.workspaceID;
  const current = () => active && read === adapterRead && workspace === store.workspaceID;
  const available = await store.read(() => api.listWebsiteAdapters(), '教学网站已就绪', current);
  if (!current()) return;
  loading.value = false;
  if (!available) return;
  const previous = JSON.stringify(adapter.value);
  adapters.value = available;
  if (initial || !adapterID.value)
    adapterID.value =
      available.find((item) => item.kind === (props.initialKind ?? 'teaching'))?.id ??
      available[0]?.id ??
      '';
  else if (previous !== JSON.stringify(adapter.value)) {
    generation++;
    result.value = undefined;
  }
}
onMounted(async () => {
  releasePlugins = api.onPluginsChanged(() => void loadAdapters());
  await loadAdapters(true);
});
async function open() {
  if (!adapter.value) return;
  const current = requestContext(),
    address = url.value,
    selected = adapterID.value;
  const ok = await store.run(async () => {
    await api.openWebsite(address, selected);
    return true;
  }, '教学网站窗口已打开');
  if (ok && current()) result.value = undefined;
}
async function inspect() {
  if (adapter.value?.kind !== 'timetable') return;
  const current = requestContext(),
    selected = adapterID.value;
  const value = await store.run(() => api.inspectWebsite(selected), '当前课表已解析');
  if (value && current() && value.adapterID === selected) {
    result.value = value;
    observedRevision.value = store.snapshot?.revision ?? '';
  }
}
async function importSchedule() {
  const proposalID = result.value?.proposalID;
  if (!proposalID || stale.value) return;
  const current = requestContext();
  const imported = await store.run(() => api.importTimetable(proposalID), '课表已导入');
  if (imported && current()) {
    store.accept(imported.snapshot);
    store.status = `已导入 ${imported.summary.meetingsImported} 个上课时段，新建 ${imported.summary.coursesCreated} 门课程`;
    await store.navigate('timetable');
    emit('close');
  }
}
</script>
<template>
  <Modal title="教学网站" wide @close="emit('close')">
    <div class="form-stack website-browser-tools">
      <div class="form-row">
        <label
          >网站类型<select v-choice aria-label="网站类型" v-model="adapterID" :disabled="loading">
            <option v-for="item in adapters" :key="item.id" :value="item.id">
              {{ item.name }}
            </option>
          </select></label
        >
        <label class="grow">页面地址<input v-model="url" type="url" /></label>
      </div>
      <p class="muted">{{ loading ? '正在读取可用教学网站…' : adapter?.description }}</p>
      <WebsiteLoginSettings v-if="adapter?.canRememberLogin" />
      <div class="setting-actions">
        <button
          class="primary"
          @click="open"
          :disabled="!!store.busy || !adapter || adapter.canOpen === false"
        >
          <ExternalLink :size="15" />打开登录窗口
        </button>
        <button
          v-if="adapter?.kind === 'timetable'"
          @click="inspect"
          :disabled="!!store.busy || adapter.canReadTimetable === false"
        >
          <FileSearch :size="15" />读取当前课表
        </button>
      </div>
      <p v-if="adapter?.issue" class="warning-banner">
        {{ adapter.issue }}。可在设置 → 插件中调整授权。
      </p>
      <p
        v-else-if="
          adapter?.kind === 'timetable' &&
          (adapter.canReadTimetable === false || adapter.canImportTimetable === false)
        "
        class="warning-banner"
      >
        部分课表权限已撤回，可在设置 → 插件中调整授权。
      </p>
      <div v-if="adapter" class="info-note">
        <Globe :size="17" /><span>{{ adapter.notice }}</span>
      </div>
      <div v-if="result && adapter?.kind === 'timetable'" class="website-result">
        <h3>{{ result.title || '课表解析结果' }}</h3>
        <p class="small muted wrap">{{ result.url }}</p>
        <p class="info-note">
          核对解析结果后导入。同名学期会更新上课时段，并保留学期日期和停课、调课记录。
        </p>
        <pre>{{ pretty }}</pre>
        <p v-if="stale" class="warning-banner">资料库已变化，请重新读取当前课表。</p>
        <div class="dialog-actions">
          <span class="spacer" /><button
            class="primary"
            @click="importSchedule"
            :disabled="
              !result.proposalID || stale || !!store.busy || adapter.canImportTimetable === false
            "
          >
            <Download :size="15" />导入本课表
          </button>
        </div>
      </div>
    </div>
  </Modal>
</template>
