import { computed, ref, watch } from 'vue';
import { useLibrary } from '../stores/library';
import { usePluginWorkbench } from '../stores/plugin-workbench';

export function useWorkspaceSidebar() {
  const store = useLibrary();
  const workbench = usePluginWorkbench();
  const topNavigation = computed(() => workbench.layout?.manifest.layout?.navigation === 'top');
  const leftSidebar = ref(true),
    topSidebar = ref(false);
  const sidebarVisible = computed({
    get: () => (topNavigation.value ? topSidebar.value : leftSidebar.value),
    set: (value: boolean) => {
      if (topNavigation.value) topSidebar.value = value;
      else leftSidebar.value = value;
    },
  });
  const sidebarWidth = ref<number>();
  try {
    const saved = Number(localStorage.getItem('teachshell.sidebar-width'));
    if (saved >= 210 && saved <= 300) sidebarWidth.value = saved;
  } catch {
    /* Display preferences are optional. */
  }
  const resizingSidebar = ref(false);
  let gripOffset = 0;
  function setSidebarWidth(width: number) {
    sidebarWidth.value = Math.max(210, Math.min(300, width));
  }
  function saveSidebarWidth() {
    try {
      localStorage.setItem('teachshell.sidebar-width', String(sidebarWidth.value));
    } catch {
      /* Keep in-memory preference. */
    }
  }
  function resizeSidebar(event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    // Keep the grabbed point fixed within the five-pixel resize handle.
    gripOffset = handle.getBoundingClientRect().right - event.clientX;
    handle.setPointerCapture(event.pointerId);
    resizingSidebar.value = true;
  }
  function moveSidebar(event: PointerEvent) {
    if (resizingSidebar.value) setSidebarWidth(event.clientX + gripOffset);
  }
  function finishSidebarResize() {
    if (!resizingSidebar.value) return;
    resizingSidebar.value = false;
    saveSidebarWidth();
  }
  function resizeSidebarKey(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    setSidebarWidth(
      event.key === 'Home'
        ? 210
        : event.key === 'End'
          ? 300
          : (sidebarWidth.value ?? 235) + (event.key === 'ArrowRight' ? 10 : -10),
    );
    saveSidebarWidth();
  }

  watch([() => store.route, topNavigation], () => {
    topSidebar.value = false;
  });
  return {
    topNavigation,
    sidebarVisible,
    sidebarWidth,
    resizingSidebar,
    resizeSidebar,
    moveSidebar,
    finishSidebarResize,
    resizeSidebarKey,
  };
}
