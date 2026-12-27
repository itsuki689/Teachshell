import { computed } from 'vue';
import { useLibrary } from '../stores/library';
import { useWorkspaceUI } from '../stores/workspace-ui';

export function useWorkspaceNavigation() {
  const store = useLibrary();
  const ui = useWorkspaceUI();
  const sections = computed(() => [
    {
      id: 'today',
      title: '今日概览',
      label: '今日',
      icon: 'calendar-today',
      active: store.route === 'today',
      open: () => store.navigate('today'),
    },
    {
      id: 'all',
      title: '全部资料',
      label: '资料',
      icon: 'tray-full',
      active: ['all', 'favorites', 'recent', 'unassigned'].includes(store.route),
      open: () => store.navigate('all'),
    },
    {
      id: 'timetable',
      title: '计划',
      label: '计划',
      icon: 'calendar',
      active: ['timetable', 'plans', 'pending'].includes(store.route),
      open: () => ui.openSchedule(),
    },
    {
      id: 'assignments',
      title: '作业中心',
      label: '作业',
      icon: 'clipboard-list',
      active: ['assignments', 'homework'].includes(store.route),
      open: () => store.navigate('assignments'),
    },
  ]);
  return { sections };
}
