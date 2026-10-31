<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { Download, ExternalLink, FileSearch, Globe } from 'lucide-vue-next';
import type { WebsiteResult } from '../../shared/api';
import { useLibrary } from '../stores/library';
import Modal from './Modal.vue';
import WebsiteLoginSettings from './WebsiteLoginSettings.vue';
const props = defineProps<{ initialKind?: 'teaching' | 'timetable' }>();
const emit = defineEmits<{ close: [] }>();
const api = window.teachshelf,
  store = useLibrary();
const kind = ref(props.initialKind ?? 'teaching');
const addresses = {
  teaching: 'https://selearning.nju.edu.cn/',
  timetable: 'https://ehallapp.nju.edu.cn/jwapp/sys/wdkb/*default/index.do',
};
const url = ref(addresses[kind.value]);
const result = ref<WebsiteResult>();
const observedRevision = ref('');
const stale = computed(() => !!result.value && observedRevision.value !== store.snapshot?.revision);
const pretty = computed(() => JSON.stringify(result.value?.data, null, 2));
let active = true,
  generation = 0;
onUnmounted(() => {
  active = false;
  generation++;
});
watch(
  () => store.workspaceID,
  () => {
    generation++;
    emit('close');
  },
);
watch(kind, (value) => {
  generation++;
  url.value = addresses[value];
  result.value = undefined;
});
function requestContext() {
  const request = ++generation,
    workspace = store.workspaceID;
  return () => active && request === generation && workspace === store.workspaceID;
}
async function open() {
  const current = requestContext(),
    address = url.value;
  const ok = await store.run(async () => {
    await api.openWebsite(address, kind.value);
    return true;
  }, '教学网站窗口已打开');
  if (ok && current()) result.value = undefined;
}
async function inspect() {
  if (kind.value !== 'timetable') return;
  const current = requestContext();
  const value = await store.run(() => api.inspectWebsite('timetable'), '当前课表已解析');
  if (value && current()) {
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
    store.navigate('timetable');
    emit('close');
  }
}
</script>
<template>
  <Modal title="教学网站" wide @close="emit('close')">
    <div class="form-stack website-browser-tools">
      <div class="form-row">
        <label
          >网站类型<select v-choice aria-label="网站类型" v-model="kind">
            <option value="teaching">南京大学教学平台</option>
            <option value="timetable">南京大学课表</option>
          </select></label
        >
        <label class="grow">页面地址<input v-model="url" type="url" /></label>
      </div>
      <p class="muted">
        {{
          kind === 'teaching'
            ? '在独立窗口访问教学平台并登录，查看课程与作业。'
            : '在独立窗口登录教务系统，打开本科课表列表后读取课表。'
        }}
      </p>
      <WebsiteLoginSettings v-if="kind === 'teaching'" />
      <div class="setting-actions">
        <button class="primary" @click="open" :disabled="!!store.busy">
          <ExternalLink :size="15" />打开登录窗口
        </button>
        <button v-if="kind === 'timetable'" @click="inspect" :disabled="!!store.busy">
          <FileSearch :size="15" />读取当前课表
        </button>
      </div>
      <div class="info-note">
        <Globe :size="17" /><span>{{
          kind === 'teaching'
            ? '教学网页在隔离窗口中运行。网站课程、作业和附件不会导入或同步到本地资料库。'
            : '课表读取仅用于导入上课安排。当前网页适配南京大学本科教务；其他学校可在计划页导入兼容格式的课表 JSON。'
        }}</span>
      </div>
      <div v-if="result && kind === 'timetable'" class="website-result">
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
            :disabled="!result.proposalID || stale || !!store.busy"
          >
            <Download :size="15" />导入本课表
          </button>
        </div>
      </div>
    </div>
  </Modal>
</template>
