import { computed, onMounted, onUnmounted, ref } from 'vue';
import { shanghaiDayKey } from '../../shared/timetable';

/** Keep DDL labels and the visible day current across sleep and focus changes. */
export function useStudyDay() {
  const now = ref(Date.now());
  const day = computed(() => shanghaiDayKey(new Date(now.value).toISOString()));
  let timer: ReturnType<typeof setTimeout>;
  function refresh() {
    clearTimeout(timer);
    now.value = Date.now();
    if (!document.hidden) timer = setTimeout(refresh, 60000 - (now.value % 60000) + 20);
  }
  onMounted(() => {
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
  });
  onUnmounted(() => {
    clearTimeout(timer);
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', refresh);
  });
  return { now, day };
}
