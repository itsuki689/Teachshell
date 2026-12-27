<script setup lang="ts">
import { computed, onUnmounted, reactive, ref } from 'vue';
import Modal from './Modal.vue';
import ScheduleTimeCursor from './ScheduleTimeCursor.vue';
import { cursorSettings, validateCursor } from '../../shared/schedule-cursor';
import { normalizeHex } from '../../shared/appearance';
import { useLibrary } from '../stores/library';
import { useUnsavedCloseGuard } from '../composables/useUnsavedCloseGuard';
const emit = defineEmits<{ close: [] }>();
const store = useLibrary(),
  form = reactive(cursorSettings(store.state.scheduleCursor)),
  choosing = ref(false);
const initial = JSON.stringify(form),
  guard = { root: store.snapshot!.root, revision: store.snapshot!.revision };
const dirty = () => initial !== JSON.stringify(form);
useUnsavedCloseGuard(dirty);
const valid = computed(() => {
  try {
    validateCursor(form);
    return true;
  } catch {
    return false;
  }
});
async function permitLeave() {
  return (
    !dirty() || (await store.confirmDiscard('放弃游标设置？', '尚未保存的修改将丢弃。', '放弃修改'))
  );
}
onUnmounted(store.registerLeaveGuard(permitLeave));
async function close() {
  if (!choosing.value && !store.busy && (await permitLeave())) emit('close');
}
async function chooseAvatar() {
  choosing.value = true;
  try {
    const png = await window.teachshelf.chooseCursorAvatar(guard);
    if (png) form.avatarPNG = png;
  } catch (error) {
    store.error = String(error);
  } finally {
    choosing.value = false;
  }
}
async function save() {
  if (!valid.value || choosing.value || store.busy) return;
  if (
    await store.change(
      () =>
        window.teachshelf.saveAppearance({ scheduleCursor: validateCursor({ ...form }) }, guard),
      '时间游标已更新',
    )
  )
    emit('close');
}
</script>
<template>
  <Modal title="当前时间游标" :width="520" @close="close">
    <form class="cursor-editor" @submit.prevent="save">
      <p class="muted">自定义计划中的时间标记 · 保存后生效；取消会放弃更改。</p>
      <div class="segmented" role="group" aria-label="游标样式">
        <button
          v-for="[value, label] in [
            ['hidden', '不显示'],
            ['line', '细圆角线'],
            ['avatar', '头像圆框线'],
          ]"
          :key="value"
          type="button"
          :class="{ active: form.style === value }"
          :aria-pressed="form.style === value"
          @click="form.style = value as typeof form.style"
        >
          {{ label }}
        </button>
      </div>
      <div class="cursor-preview">
        <ScheduleTimeCursor
          :settings="{ ...form, colorHex: normalizeHex(form.colorHex) ?? '#D95763' }"
          label="12:30"
        />
      </div>
      <div class="cursor-colors">
        <label
          >游标颜色<input
            type="color"
            :disabled="form.style === 'hidden'"
            :value="normalizeHex(form.colorHex) ?? '#D95763'"
            @input="form.colorHex = ($event.target as HTMLInputElement).value"
            aria-label="游标颜色" /></label
        ><label
          >HEX<input
            v-model="form.colorHex"
            maxlength="7"
            aria-label="游标颜色 HEX"
            :disabled="form.style === 'hidden'"
            :aria-invalid="!normalizeHex(form.colorHex)"
        /></label>
      </div>
      <p class="cursor-error field-error">
        {{ normalizeHex(form.colorHex) ? '\u00a0' : '请输入六位 HEX 颜色。' }}
      </p>
      <div class="cursor-avatar-row">
        <span class="avatar-preview"
          ><img
            v-if="form.avatarPNG"
            :src="'data:image/png;base64,' + form.avatarPNG"
            alt="游标头像"
          /><span v-else>无头像</span></span
        ><button
          type="button"
          :disabled="form.style !== 'avatar' || choosing"
          @click="chooseAvatar"
        >
          选择头像…</button
        ><button
          type="button"
          :disabled="form.style !== 'avatar' || !form.avatarPNG || choosing"
          @click="delete form.avatarPNG"
        >
          移除
        </button>
      </div>
      <label class="cursor-refresh"
        >刷新方式<select v-choice v-model="form.refresh" aria-label="游标刷新方式">
          <option value="tenMinutes">每分钟</option>
          <option value="onLaunch">仅启动时</option>
        </select></label
      >
      <p class="field-note cursor-note">
        {{
          form.refresh === 'tenMinutes'
            ? '按北京时间整分钟更新，返回窗口后自动校准。'
            : '保留本次启动时刻；重新启动应用后更新。'
        }}<br />头像随资料库保存，最大 128 KB。
      </p>
      <footer class="dialog-actions">
        <button type="button" :disabled="choosing || !!store.busy" @click="close">取消</button
        ><button class="primary" :disabled="!valid || choosing || !!store.busy">保存</button>
      </footer>
    </form>
  </Modal>
</template>
<style scoped>
.cursor-editor {
  display: grid;
  gap: 14px;
}
.cursor-editor p {
  margin: 0;
}
.cursor-preview {
  height: 56px;
  padding: 16px;
  background: var(--surface);
  border-radius: 10px;
  box-sizing: border-box;
}
.cursor-colors,
.cursor-colors label,
.cursor-refresh,
.cursor-avatar-row {
  display: flex;
  align-items: center;
  gap: 12px;
}
.cursor-colors {
  justify-content: space-between;
}
.cursor-colors input[type='color'] {
  width: 42px;
  padding: 3px;
}
.cursor-colors input:not([type='color']) {
  width: 108px;
  font-family: monospace;
}
.cursor-error {
  min-height: 18px;
}
.avatar-preview {
  width: 48px;
  height: 48px;
  display: grid;
  place-items: center;
  border: 1px solid var(--border);
  border-radius: 50%;
  overflow: hidden;
  font-size: 10px;
  color: var(--muted);
}
.avatar-preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.cursor-note {
  min-height: 40px;
  line-height: 20px;
}
</style>
