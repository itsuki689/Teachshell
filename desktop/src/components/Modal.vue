<script setup lang="ts">
import { onBeforeUnmount, onMounted, onUnmounted, ref } from 'vue';
import { X } from 'lucide-vue-next';
defineOptions({ name: 'AppModal' });
defineProps<{ title: string; wide?: boolean; width?: number }>();
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement>();
let previous: Element | null = null;
function leave(element: Element) {
  // The fading shell is no longer an open dialog or an interactive focus target.
  element.setAttribute('inert', '');
  element.setAttribute('aria-hidden', 'true');
  element.querySelector('[role="dialog"]')?.removeAttribute('role');
}
function animateRemoval() {
  // A Transition owned by this component cannot defer its parent's v-if removal.
  // Keep only an inert visual snapshot; the real dialog and its state close now.
  const source = panel.value?.closest<HTMLElement>('.modal-backdrop');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  if (!source?.isConnected || motion.matches || document.hidden) return;
  // Cloning a browsing/playback context can reload a revoked preview or resume media.
  // Such previews close immediately; only ordinary forms get a visual exit snapshot.
  if (source.querySelector('iframe, video, audio, webview, object, embed')) return;
  const shell = source.cloneNode(true) as HTMLElement;
  shell.className = 'modal-backdrop modal-leave-active';
  shell.dataset.modalExiting = '';
  leave(shell);
  for (const node of shell.querySelectorAll('[id], [role]')) {
    node.removeAttribute('id');
    node.removeAttribute('role');
  }
  shell.style.opacity = getComputedStyle(source).opacity;
  const content = shell.querySelector<HTMLElement>('.modal');
  if (content && panel.value) content.style.transform = getComputedStyle(panel.value).transform;
  let frame = 0,
    timer: ReturnType<typeof setTimeout>;
  function finish() {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    motion.removeEventListener('change', motionChanged);
    document.removeEventListener('visibilitychange', visibilityChanged);
    shell.remove();
  }
  function motionChanged() {
    if (motion.matches) finish();
  }
  function visibilityChanged() {
    if (document.hidden) finish();
  }
  shell.addEventListener('transitionend', (event) => {
    if (event.target === shell && event.propertyName === 'opacity') finish();
  });
  motion.addEventListener('change', motionChanged);
  document.addEventListener('visibilitychange', visibilityChanged);
  document.body.append(shell);
  const duration = Math.max(
    0,
    ...getComputedStyle(shell)
      .transitionDuration.split(',')
      .map((value) => parseFloat(value) * (value.trim().endsWith('ms') ? 1 : 1000)),
  );
  // Flush the initial opacity before starting; the timer also covers a missed event.
  shell.getBoundingClientRect();
  frame = requestAnimationFrame(() => {
    shell.classList.add('modal-leave-to');
    shell.style.opacity = '0';
    if (content) content.style.transform = 'translateY(-10px)';
  });
  timer = setTimeout(finish, duration + 80);
}
function focusable(dialog: HTMLElement) {
  return Array.from(
    dialog.querySelectorAll<HTMLElement>('button, input, textarea, select, [tabindex="0"]'),
  ).filter(
    (node) =>
      node.tabIndex >= 0 &&
      !node.matches(':disabled') &&
      !node.closest('[inert]') &&
      node.checkVisibility({ visibilityProperty: true }),
  );
}
function key(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing) return;
  const overlays = document.querySelectorAll('.modal-backdrop:not([inert])');
  if (panel.value && !overlays[overlays.length - 1]?.contains(panel.value)) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    emit('close');
  }
  if (e.key === 'Tab' && panel.value) {
    const nodes = focusable(panel.value);
    const first = nodes[0],
      last = nodes.at(-1);
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first?.focus();
    }
  }
}
onMounted(() => {
  previous = document.activeElement;
  document.addEventListener('keydown', key);
  if (!panel.value) return;
  const nodes = focusable(panel.value);
  const initial =
    nodes.find((node) => node.matches('[autofocus], [data-initial-focus]')) ??
    nodes.find((node) => node.matches('input:read-write, textarea:read-write')) ??
    nodes.find((node) => node.matches('select, input:not([readonly])')) ??
    nodes[0];
  initial?.focus();
});
onBeforeUnmount(animateRemoval);
onUnmounted(() => {
  document.removeEventListener('keydown', key);
  if (previous instanceof HTMLElement) previous.focus();
});
</script>
<template>
  <Transition name="modal" appear @before-leave="leave">
    <div class="modal-backdrop" @mousedown.self="emit('close')">
      <section
        ref="panel"
        class="modal"
        :class="{ wide }"
        :style="width ? { width: width + 'px' } : undefined"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
      >
        <header>
          <h2>{{ title }}</h2>
          <button type="button" class="icon-button" aria-label="关闭" @click="emit('close')">
            <X :size="18" />
          </button>
        </header>
        <div class="modal-body"><slot /></div>
      </section>
    </div>
  </Transition>
</template>
<style>
.modal-enter-active,
.modal-leave-active {
  transition: opacity 160ms ease-out;
}
.modal-enter-active .modal,
.modal-leave-active .modal {
  transition: transform 160ms cubic-bezier(0.16, 1, 0.3, 1);
}
.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}
.modal-enter-from .modal,
.modal-leave-to .modal {
  transform: translateY(-10px);
}
.modal-leave-active {
  pointer-events: none;
}
@media (prefers-reduced-motion: reduce) {
  .modal-enter-active,
  .modal-leave-active,
  .modal-enter-active .modal,
  .modal-leave-active .modal {
    transition: none;
  }
}
</style>
