import { computed, onMounted, onUnmounted, ref } from 'vue';
import { shanghaiDayKey } from '../../shared/timetable';
import { cursorSettings, cursorReading } from '../../shared/schedule-cursor';
import { useLibrary } from '../stores/library';
let launch: Promise<number> | undefined;
export function useScheduleCursor() {
  const store = useLibrary(),
    now = ref(Date.now()),
    launchedAt = ref(now.value);
  const settings = computed(() => cursorSettings(store.state.scheduleCursor));
  let timer: ReturnType<typeof setTimeout> | undefined,
    alive = true;
  function tick() {
    clearTimeout(timer);
    if (!alive) return;
    now.value = Date.now();
    if (!document.hidden) timer = setTimeout(tick, 60000 - (now.value % 60000) + 20);
  }
  onMounted(() => {
    (launch ??= window.teachshelf.scheduleLaunchedAt())
      .then((value) => {
        if (alive) launchedAt.value = value;
      })
      .catch(() => {});
    tick();
    document.addEventListener('visibilitychange', tick);
  });
  onUnmounted(() => {
    alive = false;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', tick);
  });
  return {
    settings,
    today: computed(() => shanghaiDayKey(new Date(now.value).toISOString())),
    reading: computed(() => cursorReading(now.value, launchedAt.value, settings.value.refresh)),
  };
}
