import { nextTick, onUnmounted, type Ref } from 'vue';

/** FLIP only after committed changes; pointer tracking itself remains immediate. */
export function useScheduleMotion(root: Ref<HTMLElement | undefined>) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const animations = new Set<Animation>();
  function reset() {
    for (const animation of animations) animation.cancel();
    animations.clear();
  }
  function capture(overrides?: Map<string, DOMRect>) {
    const before = new Map<string, DOMRect>();
    root.value?.querySelectorAll<HTMLElement>('.timeline-event').forEach((el) => {
      before.set(el.dataset.eventId!, el.getBoundingClientRect());
    });
    overrides?.forEach((rect, id) => before.set(id, rect));
    return async (duration = 340) => {
      await nextTick();
      if (reduced.matches) return;
      root.value?.querySelectorAll<HTMLElement>('.timeline-event').forEach((el) => {
        const old = before.get(el.dataset.eventId!),
          box = el.getBoundingClientRect();
        if (!old || !box.width || !box.height) return;
        const x = old.x - box.x,
          y = old.y - box.y;
        if (Math.abs(x) + Math.abs(y) + Math.abs(old.height - box.height) < 0.5) return;
        const animation = el.animate(
          [
            {
              transform: `translate(${x}px, ${y}px) scale(${old.width / box.width}, ${old.height / box.height})`,
              transformOrigin: 'top left',
            },
            { transform: 'none', transformOrigin: 'top left' },
          ],
          { duration, easing: 'cubic-bezier(.22,1.04,.36,1)' },
        );
        animations.add(animation);
        animation.onfinish = () => animations.delete(animation);
      });
    };
  }
  reduced.addEventListener('change', reset);
  onUnmounted(() => {
    reset();
    reduced.removeEventListener('change', reset);
  });
  return { capture, reset };
}
