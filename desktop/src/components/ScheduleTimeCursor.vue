<script setup lang="ts">
import type { ScheduleCursorSettings } from '../../shared/schedule-cursor';
defineProps<{ settings: ScheduleCursorSettings; label: string }>();
</script>
<template>
  <div
    v-if="settings.style !== 'hidden'"
    class="schedule-time-cursor"
    :style="{ '--cursor-color': settings.colorHex }"
    role="img"
    :aria-label="'当前时间，' + label + '，北京时间'"
  >
    <i class="cursor-line" />
    <span v-if="settings.style === 'avatar'" class="cursor-avatar"
      ><img v-if="settings.avatarPNG" :src="'data:image/png;base64,' + settings.avatarPNG" alt=""
    /></span>
    <small>{{ label }}</small>
  </div>
</template>
<style scoped>
.schedule-time-cursor {
  position: relative;
  height: 24px;
  pointer-events: none;
  color: var(--cursor-color);
  flex-shrink: 0;
}
.cursor-line {
  position: absolute;
  top: 10.5px;
  inset-inline: 0;
  height: 3px;
  border-radius: 2px;
  background: var(--cursor-color);
  box-shadow: 0 0 0 0.5px var(--bg);
}
.cursor-avatar {
  position: absolute;
  top: 0;
  left: 0;
  width: 24px;
  height: 24px;
  border: 2px solid var(--cursor-color);
  background: var(--bg);
  border-radius: 50%;
  overflow: hidden;
  box-sizing: border-box;
}
.cursor-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
small {
  position: absolute;
  right: 0;
  top: -3px;
  padding: 0 3px;
  background: var(--bg);
  border-radius: 8px;
  font-size: 9px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
</style>
