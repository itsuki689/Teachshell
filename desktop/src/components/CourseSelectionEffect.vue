<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
const props = defineProps<{
  selected: boolean;
  hovered: boolean;
  enabled: boolean;
  color: string;
}>();
const canvas = ref<HTMLCanvasElement>();
let raf = 0,
  last = 0,
  progress = 0,
  elapsed = 0,
  visible = true,
  active = document.hasFocus();
let resize: ResizeObserver | undefined, intersection: IntersectionObserver | undefined;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
function draw() {
  const el = canvas.value,
    ctx = el?.getContext('2d');
  if (!el || !ctx) return;
  const { width, height } = el.getBoundingClientRect(),
    scale = Math.min(2, devicePixelRatio);
  if (el.width !== Math.round(width * scale) || el.height !== Math.round(height * scale)) {
    el.width = Math.round(width * scale);
    el.height = Math.round(height * scale);
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!props.enabled || reduced.matches || !progress) return;
  const color = /^#[a-f0-9]{6}$/i.test(props.color) ? props.color : '#39786B';
  const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)).join(',');
  const dark = document.documentElement.dataset.theme === 'dark';
  for (let row = 0; row < Math.ceil(height / 6); row++) {
    const jag =
      progress >= 1
        ? 0
        : 6 *
          Math.round(
            1.6 * Math.sin(row * 0.9 + elapsed * 1.1) + 0.7 * Math.sin(row * 2.3 + elapsed * 0.6),
          );
    const end = Math.min(width, Math.max(0, width * progress + jag));
    for (let column = 0; column < Math.ceil(end / 6); column++) {
      const hash = Math.sin(column * 12.9898 + row * 78.233) * 43758.5453,
        seed = hash - Math.floor(hash);
      const breath = Math.sin(elapsed * (0.5 + seed * 0.7) + seed * 40);
      ctx.fillStyle = `rgba(${rgb},${(dark ? 0.16 : 0.1) + (breath + 1) * 0.018})`;
      ctx.fillRect(
        column * 6,
        row * 6,
        Math.min(6, end - column * 6),
        Math.min(6, height - row * 6),
      );
      ctx.strokeStyle =
        breath > 0.45
          ? `rgba(255,255,255,${dark ? 0.1 : 0.42})`
          : `rgba(${rgb},${dark ? 0.2 : 0.12})`;
      ctx.lineWidth = 0.6;
      ctx.strokeRect(
        column * 6 + 0.3,
        row * 6 + 0.3,
        Math.max(0, Math.min(6, end - column * 6) - 0.6),
        Math.max(0, Math.min(6, height - row * 6) - 0.6),
      );
    }
  }
}
function frame(time: number) {
  raf = 0;
  const dynamic = props.enabled && !reduced.matches && visible && active && !document.hidden;
  if (!dynamic) {
    draw();
    return;
  }
  const target = props.selected || props.hovered;
  if (time - last >= (progress === 1 && target ? 1000 / 12 : 1000 / 30)) {
    const delta = last ? Math.min(0.1, (time - last) / 1000) : 0;
    last = time;
    elapsed += delta;
    progress = Math.max(0, Math.min(1, progress + delta * (target ? 1 / 4.6 : -1 / 0.72)));
    draw();
  }
  if (target || progress > 0) raf = requestAnimationFrame(frame);
}
function wake() {
  cancelAnimationFrame(raf);
  last = 0;
  draw();
  raf = requestAnimationFrame(frame);
}
function focus(event: FocusEvent) {
  active = event.type === 'focus';
  wake();
}
watch(() => [props.selected, props.hovered, props.enabled, props.color], wake);
onMounted(() => {
  resize = new ResizeObserver(wake);
  resize.observe(canvas.value!);
  intersection = new IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting;
    wake();
  });
  intersection.observe(canvas.value!);
  window.addEventListener('focus', focus);
  window.addEventListener('blur', focus);
  document.addEventListener('visibilitychange', wake);
  reduced.addEventListener('change', wake);
  wake();
});
onUnmounted(() => {
  cancelAnimationFrame(raf);
  resize?.disconnect();
  intersection?.disconnect();
  window.removeEventListener('focus', focus);
  window.removeEventListener('blur', focus);
  document.removeEventListener('visibilitychange', wake);
  reduced.removeEventListener('change', wake);
});
</script>
<template><canvas ref="canvas" class="course-selection-effect" aria-hidden="true" /></template>
<style scoped>
.course-selection-effect {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  border-radius: inherit;
  z-index: 0;
}
</style>
