<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import Modal from './Modal.vue';
import { useLibrary } from '../stores/library';
import { useUnsavedCloseGuard } from '../composables/useUnsavedCloseGuard';
import type { MinuteRange } from '../../shared/schedule-drag';
import type { WorkspaceGuard } from '../../shared/api';
import { accentPresets, normalizeHex } from '../../shared/appearance';
import { quickPlanValues } from '../../shared/schedule-quick-add';
const props = defineProps<{
  day: string;
  range: MinuteRange;
  courseID?: string;
  colorHex: string;
  guard: WorkspaceGuard;
}>();
const emit = defineEmits<{ close: [] }>();
const store = useLibrary(),
  titleInput = ref<HTMLInputElement>();
const form = reactive({ title: '', location: '', colorHex: props.colorHex });
const dirty = () => !!form.title || !!form.location || form.colorHex !== props.colorHex;
useUnsavedCloseGuard(dirty);
onMounted(() => titleInput.value?.focus());
const clock = (n: number) =>
  `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const valid = computed(() => {
  try {
    quickPlanValues({ ...props, ...form });
    return true;
  } catch {
    return false;
  }
});
async function permitLeave() {
  return (
    !dirty() ||
    (await store.confirmDiscard(
      '放弃快捷计划？',
      '尚未保存的计划名称、地点和颜色将丢弃。',
      '放弃修改',
    ))
  );
}
onUnmounted(store.registerLeaveGuard(permitLeave));
async function close() {
  if (!store.busy && (await permitLeave())) emit('close');
}
async function save() {
  if (!valid.value || store.busy) return;
  const result = await store.change(
    () =>
      window.teachshelf.createQuickPlan(
        {
          day: props.day,
          range: { ...props.range },
          courseID: props.courseID,
          ...form,
          colorHex: normalizeHex(form.colorHex)!,
        },
        { ...props.guard },
      ),
    '计划已添加',
  );
  if (result) emit('close');
}
</script>
<template>
  <Modal title="快捷添加" :width="500" @close="close">
    <form class="form-stack" @submit.prevent="save">
      <p class="muted">{{ day }} · {{ clock(range.start) }}–{{ clock(range.end) }} · 北京时间</p>
      <label
        >计划名称<input
          ref="titleInput"
          v-model="form.title"
          maxlength="500"
          required
          aria-label="快捷计划名称"
      /></label>
      <label
        >地点（可选）<input v-model="form.location" maxlength="10000" aria-label="快捷计划地点"
      /></label>
      <div class="quick-plan-color">
        <span>计划颜色</span>
        <input
          type="color"
          :value="normalizeHex(form.colorHex) ?? props.colorHex"
          @input="form.colorHex = ($event.target as HTMLInputElement).value"
          aria-label="快捷计划颜色"
        />
        <div class="quick-plan-preset">
          <select v-choice v-model="form.colorHex" aria-label="快捷计划预设颜色">
            <option
              v-if="!accentPresets.some((p) => p[1] === form.colorHex)"
              :value="form.colorHex"
            >
              自定义
            </option>
            <option v-for="[name, hex] in accentPresets" :key="hex" :value="hex">{{ name }}</option>
          </select>
        </div>
        <input
          class="quick-plan-hex"
          v-model="form.colorHex"
          maxlength="7"
          aria-label="快捷计划颜色 HEX"
        />
      </div>
      <p v-if="!normalizeHex(form.colorHex)" class="field-note">
        请输入六位 HEX 颜色，例如 #8058A1。
      </p>
      <div class="dialog-actions">
        <button type="button" :disabled="!!store.busy" @click="close">取消</button
        ><button class="primary" :disabled="!valid || !!store.busy">添加计划</button>
      </div>
    </form>
  </Modal>
</template>
<style scoped>
.quick-plan-color {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.quick-plan-color input[type='color'] {
  width: 40px;
  height: 32px;
  padding: 3px;
}
.quick-plan-preset {
  width: 120px;
  margin-left: auto;
}
.quick-plan-color .quick-plan-hex {
  width: 95px;
  font-family: monospace;
}
</style>
