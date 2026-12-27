<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Check } from 'lucide-vue-next';
import type { Snapshot } from '../../shared/api';
import { accentPresets, normalizeHex } from '../../shared/appearance';
import type { Course } from '../../shared/model';
import { useLibrary } from '../stores/library';
import { useUnsavedCloseGuard } from '../composables/useUnsavedCloseGuard';
import Modal from './Modal.vue';
const api = window.teachshelf;
const props = defineProps<{ course?: Course }>();
const emit = defineEmits<{ close: [] }>();
const store = useLibrary();
const form = reactive({
  name: props.course?.name ?? '',
  semester: props.course?.semester ?? '',
  teacher: props.course?.teacher ?? '',
  colorHex: props.course?.colorHex ?? accentPresets[0][1],
});
const color = computed(() => normalizeHex(form.colorHex));
const draft = computed(() => JSON.stringify({ ...form, colorHex: color.value }));
const initial = draft.value;
const dirty = computed(() => draft.value !== initial);
const saving = ref(false);
useUnsavedCloseGuard(() => dirty.value || saving.value);
async function mayDiscard() {
  if (saving.value || store.confirmRequest) return false;
  return (
    !dirty.value || (await store.confirmDiscard('丢弃未保存的课程修改？', '选择取消可继续编辑。'))
  );
}
async function close() {
  if (await mayDiscard()) emit('close');
}
async function persist(write: () => Promise<Snapshot>, message: string) {
  if (saving.value || store.confirmRequest) return;
  saving.value = true;
  try {
    const value = await store.change(write, message);
    if (!value) return;
    if (!props.course) {
      const c = value.state.courses.at(-1);
      if (c) await store.navigate('course:' + c.id);
    }
    emit('close');
  } finally {
    saving.value = false;
  }
}
function save() {
  return persist(
    () =>
      props.course ? api.updateCourse(props.course.id, { ...form }) : api.createCourse({ ...form }),
    '课程已保存',
  );
}
async function archive() {
  const course = props.course;
  if (!course || !(await mayDiscard())) return;
  await persist(
    () => api.updateCourse(course.id, { isArchived: !course.isArchived }),
    '课程归档状态已更新',
  );
}
async function remove() {
  const course = props.course;
  if (!course || saving.value || store.confirmRequest) return;
  if (
    !(await store.confirm(
      '删除课程？',
      (dirty.value ? '未保存的修改将丢弃。' : '') +
        '课程资料会保留并移至未分类，关联计划也会保留。此操作会解除文件夹分组及教学网站连接。',
      '删除课程',
    ))
  )
    return;
  await persist(() => api.deleteCourse(course.id), '课程已删除，资料已保留');
}
</script>
<template>
  <Modal :width="460" :title="course ? '编辑课程' : '新建课程'" @close="close"
    ><form class="form-stack" :inert="saving" @submit.prevent="save">
      <label
        >课程名称<input
          v-model="form.name"
          required
          maxlength="500"
          placeholder="例如：高等数学"
          autofocus
      /></label>
      <div class="form-row">
        <label
          >学期标签（可选）<input
            v-model="form.semester"
            aria-label="学期"
            placeholder="仅用于库内筛选" /></label
        ><label>教师<input v-model="form.teacher" placeholder="教师姓名" /></label>
      </div>
      <div class="course-color">
        <label class="color-field">
          课程颜色<input type="color" v-model="form.colorHex" title="自定义课程颜色" />
        </label>
        <div role="group" aria-label="课程预设颜色" class="course-presets">
          <button
            v-for="[name, hex] in accentPresets"
            :key="hex"
            type="button"
            :title="name"
            :aria-label="name"
            :aria-pressed="color === hex"
            :style="{ background: hex }"
            @click="form.colorHex = hex"
          >
            <Check v-if="color === hex" :size="16" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div class="dialog-actions">
        <template v-if="course"
          ><button type="button" class="danger-text" @click="remove">删除课程</button
          ><button type="button" @click="archive">
            {{ course.isArchived ? '恢复课程' : '归档课程' }}
          </button></template
        ><span class="spacer" /><button type="button" @click="close">取消</button
        ><button class="primary" :disabled="!form.name.trim() || !!store.busy">保存</button>
      </div>
    </form></Modal
  >
</template>

<style scoped>
.course-color {
  display: grid;
  gap: 10px;
}
.course-presets {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(24px, 1fr));
  gap: 8px;
}
.course-presets button {
  min-height: 28px;
  padding: 0;
  border: 0;
  color: white;
}
.course-presets button:hover {
  box-shadow: inset 0 0 0 2px #fff6;
}
</style>
