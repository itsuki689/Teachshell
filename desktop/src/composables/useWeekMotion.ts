import { nextTick, onUnmounted, type Ref } from 'vue';
import { weekSettleDuration } from '../../shared/schedule-navigation';
export function useWeekMotion(strip: Ref<HTMLElement | undefined>, enabled: () => boolean) {
  let animation: Animation | undefined,
    token = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const available = () => enabled() && !reduced.matches && !!strip.value;
  function position() {
    const el = strip.value;
    if (!el) return 0;
    const transform = getComputedStyle(el).transform;
    return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41;
  }
  function stop() {
    const x = position();
    animation?.cancel();
    animation = undefined;
    if (strip.value) strip.value.style.transform = `translate3d(${x}px,0,0)`;
    return x;
  }
  function reset() {
    token++;
    animation?.cancel();
    animation = undefined;
    if (strip.value) strip.value.style.transform = '';
  }
  function begin() {
    token++;
    if (!available()) {
      reset();
      return 0;
    }
    return stop();
  }
  function drag(x: number) {
    if (!available()) return;
    animation?.cancel();
    animation = undefined;
    const el = strip.value!;
    el.style.transform = `translate3d(${Math.max(-el.clientWidth, Math.min(el.clientWidth, x))}px,0,0)`;
  }
  function settle(from: number, velocity = 0, button = false) {
    const el = strip.value;
    if (!el) return;
    if (!available() || !from) {
      reset();
      return;
    }
    el.style.transform = 'translate3d(0,0,0)';
    const duration = button ? 240 : weekSettleDuration(from, velocity, el.clientWidth);
    const tangent = Math.min(3, Math.max(0, (velocity * duration) / 1000 / -from));
    animation = el.animate(
      [{ transform: `translate3d(${from}px,0,0)` }, { transform: 'translate3d(0,0,0)' }],
      {
        duration,
        easing: `cubic-bezier(.2,${tangent * 0.2},.65,1)`,
      },
    );
    const current = animation;
    current.onfinish = () => {
      if (animation === current) animation = undefined;
    };
  }
  async function navigate(offset: number, mutate: () => void, velocity = 0, gesture = false) {
    const current = ++token,
      el = strip.value,
      start = available() ? stop() : 0,
      width = el?.clientWidth ?? 0;
    mutate();
    await nextTick();
    if (current !== token) return;
    // Adjacent pages are already mounted. Rebase the presented position after
    // Vue updates their dates, so reversing an unfinished slide is continuous.
    settle(Math.max(-width, Math.min(width, start + offset * width)), velocity, !gesture);
  }
  reduced.addEventListener('change', reset);
  onUnmounted(() => {
    reset();
    reduced.removeEventListener('change', reset);
  });
  return { navigate, begin, drag, reset, stop, settle, available };
}
