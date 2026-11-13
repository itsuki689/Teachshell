<script setup lang="ts">
import { computed } from 'vue';
import { accentPresets, normalizeHex } from '../../shared/appearance';
const props = defineProps<{ modelValue?: string; inheritedHex: string }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const hex = computed({
  get: () => props.modelValue ?? props.inheritedHex,
  set: (value) => emit('update:modelValue', value),
});
</script>
<template>
  <div class="plan-color-control">
    <label
      >计划颜色<input
        type="color"
        :value="normalizeHex(hex) ?? inheritedHex"
        @input="hex = ($event.target as HTMLInputElement).value"
        aria-label="计划颜色"
    /></label>
    <select v-choice v-model="hex" aria-label="计划预设颜色">
      <option v-if="!accentPresets.some((p) => p[1] === hex)" :value="hex">自定义</option>
      <option v-for="[name, color] in accentPresets" :key="color" :value="color">{{ name }}</option>
    </select>
    <input
      v-model="hex"
      maxlength="7"
      aria-label="计划颜色 HEX"
      :aria-invalid="!normalizeHex(hex)"
      autocomplete="off"
      spellcheck="false"
    />
    <p v-if="!normalizeHex(hex)" class="field-error">请输入六位 HEX 颜色，例如 #8058A1。</p>
  </div>
</template>
<style scoped>
.plan-color-control {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.plan-color-control label {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-right: auto;
}
.plan-color-control input[type='color'] {
  width: 40px;
  height: 32px;
  padding: 3px;
}
.plan-color-control :deep(.choice-trigger) {
  width: 115px;
}
.plan-color-control input:not([type='color']) {
  width: 100px;
  font-family: monospace;
}
.plan-color-control p {
  flex-basis: 100%;
}
</style>
