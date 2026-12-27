import { defineStore } from 'pinia';
import { computed, reactive, ref } from 'vue';
import { emptyLibrary } from '../../shared/model.ts';
import type { Snapshot, Settings, WorkspaceGuard } from '../../shared/api';
import type { PlanFilter } from '../composables/plan-filter';
export type PlanOrigin =
  | {
      kind: 'list';
      embedded: boolean;
      query: string;
      courseID: string;
      filter: PlanFilter;
      selectedKey: string;
      historyID: string | null;
    }
  | { kind: 'week'; eventID: string; selectedDay?: string };
interface WorkspaceLocation {
  route: string;
  folderID?: string;
  homeworkCourse?: string;
  planOrigin?: PlanOrigin;
}
export const useLibrary = defineStore('library', () => {
  const snapshot = ref<Snapshot | null>(null),
    settings = ref<Settings | null>(null),
    error = ref(''),
    status = ref('正在打开资料库…'),
    writes = reactive(new Map<symbol, string>()),
    reads = reactive(new Map<symbol, string>()),
    busy = computed(() => writes.size),
    reading = computed(() => reads.size),
    statusText = computed(
      () => [...writes.values()].at(-1) ?? [...reads.values()].at(-1) ?? status.value,
    ),
    route = ref('all'),
    homeworkCourse = ref<string>(),
    folderID = ref<string | undefined>(),
    selected = ref<string[]>([]);
  const backHistory = ref<WorkspaceLocation[]>([]),
    forwardHistory = ref<WorkspaceLocation[]>([]),
    planOrigin = ref<PlanOrigin>(),
    searchNavigationID = ref(0);
  let leaveGuard: (() => Promise<boolean>) | undefined;
  let switchGuard: (() => Promise<boolean>) | undefined;
  const confirmRequest = ref<{
    title: string;
    detail: string;
    action: string;
    destructive: boolean;
  } | null>(null);
  let confirmResolve: ((v: boolean) => void) | undefined;
  const state = computed(() => snapshot.value?.state ?? emptyLibrary());
  const materialsByID = computed(() => new Map(state.value.materials.map((m) => [m.id, m])));
  const workspaceID = computed(() => snapshot.value?.workspaceID ?? snapshot.value?.root);
  const courseID = computed(() =>
    route.value.startsWith('course:') ? route.value.slice(7) : undefined,
  );
  const course = computed(() => state.value.courses.find((c) => c.id === courseID.value));
  const pluginLocations = ref(new Map<string, string>());
  const title = computed(
    () =>
      course.value?.name ??
      pluginLocations.value.get(route.value) ??
      {
        all: '全部资料',
        today: '今日概览',
        assignments: '作业中心',
        favorites: '我的收藏',
        recent: '最近打开',
        unassigned: '未分类',
        plans: '计划',
        timetable: '课表',
        homework: '作业文件夹',
        pending: '待完成计划',
        assistant: 'AI 助手',
        reminders: '提醒',
        settings: '设置',
      }[route.value] ??
      '资料库',
  );
  const canGoBack = computed(() => backHistory.value.length > 0),
    canGoForward = computed(() => forwardHistory.value.length > 0);
  const location = () => ({
    route: route.value,
    folderID: folderID.value,
    homeworkCourse: homeworkCourse.value,
  });
  const sameLocation = (a: WorkspaceLocation, b: WorkspaceLocation) =>
    a.route === b.route && a.folderID === b.folderID && a.homeworkCourse === b.homeworkCourse;
  function validLocation(value: WorkspaceLocation) {
    if (value.route === 'plugin-workbench' || value.route.startsWith('plugin:'))
      return pluginLocations.value.has(value.route);
    const id = value.route.startsWith('course:') ? value.route.slice(7) : undefined;
    if (id && !state.value.courses.some((c) => c.id === id)) return false;
    if (value.homeworkCourse && !state.value.courses.some((c) => c.id === value.homeworkCourse))
      return false;
    if (value.folderID)
      return (
        (id || value.route === 'unassigned') &&
        state.value.materialFolders.some((f) => f.id === value.folderID && f.courseID === id)
      );
    return true;
  }
  let navigationSequence = 0;
  function applyLocation(value: WorkspaceLocation) {
    if (!sameLocation(location(), value)) {
      navigationSequence++;
      // Detach the previous page's progress without cancelling IPC or unlocking writes.
      reads.clear();
      status.value = '本地资料库已就绪';
    }
    route.value = value.route;
    folderID.value = value.folderID;
    homeworkCourse.value = value.homeworkCourse;
    planOrigin.value = value.planOrigin;
    selected.value = [];
  }
  function setPluginLocations(locations: { route: string; title: string }[]) {
    pluginLocations.value = new Map(locations.map((item) => [item.route, item.title]));
    backHistory.value = backHistory.value.filter(validLocation);
    forwardHistory.value = forwardHistory.value.filter(validLocation);
    if (
      (route.value === 'plugin-workbench' || route.value.startsWith('plugin:')) &&
      !pluginLocations.value.has(route.value)
    )
      applyLocation(backHistory.value.pop() ?? { route: 'all' });
  }
  function workspaceGuard(): WorkspaceGuard | undefined {
    return snapshot.value
      ? { root: snapshot.value.root, revision: snapshot.value.revision }
      : undefined;
  }
  function isCurrentGuard(guard: WorkspaceGuard | undefined) {
    return (
      !!guard && guard.root === snapshot.value?.root && guard.revision === snapshot.value?.revision
    );
  }
  function registerLeaveGuard(guard: () => Promise<boolean>) {
    leaveGuard = guard;
    return () => {
      if (leaveGuard === guard) leaveGuard = undefined;
    };
  }
  async function requestLeave() {
    const context = workspaceID.value;
    const approved = leaveGuard ? await leaveGuard() : true;
    return approved && context === workspaceID.value;
  }
  // Chat stays mounted when navigating between pages. It only loses its
  // draft and running session when the entire library is replaced.
  function registerSwitchGuard(guard: () => Promise<boolean>) {
    switchGuard = guard;
    return () => {
      if (switchGuard === guard) switchGuard = undefined;
    };
  }
  async function requestSwitch() {
    const context = workspaceID.value;
    if (busy.value || (switchGuard && !(await switchGuard()))) return false;
    return context === workspaceID.value && (await requestLeave()) && !busy.value;
  }
  async function navigate(
    to: string,
    folder?: string,
    origin?: PlanOrigin,
    homeworkCourseID?: string,
  ) {
    const destination = {
      route: to,
      folderID: folder,
      homeworkCourse: to === 'homework' ? homeworkCourseID : undefined,
    };
    if (!validLocation(destination) || !(await requestLeave()) || !validLocation(destination))
      return false;
    const previous = { ...location(), planOrigin: origin };
    if (!sameLocation(previous, destination)) {
      if (!backHistory.value.length || !sameLocation(backHistory.value.at(-1)!, previous))
        backHistory.value.push(previous);
      if (backHistory.value.length > 60) backHistory.value.splice(0, backHistory.value.length - 60);
      forwardHistory.value = [];
    }
    applyLocation(destination);
    return true;
  }
  async function stepHistory(backwards: boolean) {
    if (!(await requestLeave())) return;
    const source = backwards ? backHistory : forwardHistory,
      target = backwards ? forwardHistory : backHistory;
    let destination: WorkspaceLocation | undefined;
    while (source.value.length && !destination) {
      const next = source.value.pop()!;
      if (validLocation(next)) destination = next;
    }
    if (!destination) return;
    target.value.push(location());
    if (target.value.length > 60) target.value.shift();
    applyLocation(destination);
  }
  async function revealMaterial(id: string, origin?: PlanOrigin) {
    const item = materialsByID.value.get(id);
    if (!item) return false;
    if (
      !(await navigate(
        item.courseID ? 'course:' + item.courseID : 'unassigned',
        item.folderID,
        origin,
      ))
    )
      return false;
    searchNavigationID.value++;
    selected.value = [item.id];
    return true;
  }
  function resetNavigation(home: 'today' | 'all') {
    backHistory.value = [];
    forwardHistory.value = [];
    applyLocation({ route: home });
    selected.value = [];
  }
  function accept(value: Snapshot) {
    // An older IPC reply can arrive after a newer filesystem/MCP change event.
    if (snapshot.value && value.sequence <= snapshot.value.sequence) return false;
    const first = !snapshot.value;
    const switched = !first && workspaceID.value !== (value.workspaceID ?? value.root);
    snapshot.value = value;
    if (switched) {
      reads.clear();
      decide(false);
      leaveGuard = undefined;
      switchGuard = undefined;
      error.value = '';
    }
    if (first || switched) resetNavigation(value.openedAs === 'semester' ? 'today' : 'all');
    backHistory.value = backHistory.value.filter(validLocation);
    forwardHistory.value = forwardHistory.value.filter(validLocation);
    if (courseID.value && !value.state.courses.some((c) => c.id === courseID.value))
      applyLocation({ route: 'all' });
    else if (!validLocation(location())) folderID.value = undefined;
    selected.value = selected.value.filter((id) => value.state.materials.some((m) => m.id === id));
    return true;
  }
  async function perform<T>(
    fn: () => Promise<T>,
    label: string,
    workspaceScoped: boolean,
    activity: Map<symbol, string>,
    progress: string,
    isCurrent = () => true,
  ): Promise<T | undefined> {
    const context = workspaceID.value;
    const current = () =>
      isCurrent() && (!workspaceScoped || !context || context === workspaceID.value);
    const startedOn = navigationSequence;
    const id = Symbol();
    activity.set(id, progress);
    try {
      const value = await fn();
      if (!current()) return undefined;
      if (!workspaceScoped || startedOn === navigationSequence) status.value = label;
      return value;
    } catch (e) {
      if (!current() || !activity.has(id)) return undefined;
      error.value = e instanceof Error ? e.message : String(e);
      status.value = '操作未完成';
      return undefined;
    } finally {
      activity.delete(id);
    }
  }
  function run<T>(
    fn: () => Promise<T>,
    label = '已保存',
    workspaceScoped = true,
    progress = '正在处理…',
  ) {
    return perform(fn, label, workspaceScoped, writes, progress);
  }
  // Read-only loading remains visible without swallowing unrelated input.
  // Page/request guards also prevent late reads from posting stale notifications.
  function read<T>(fn: () => Promise<T>, label = '已加载', isCurrent = () => true) {
    return perform(fn, label, true, reads, '正在加载…', isCurrent);
  }
  async function importTimetable(proposalID?: string) {
    const result = await run(
      () => window.teachshelf.importTimetable(proposalID),
      '课表已导入',
      true,
      '正在导入课表…',
    );
    if (result === null) status.value = '已取消导入课表';
    return result;
  }
  async function change(fn: () => Promise<Snapshot>, label = '已保存') {
    const result = await run(fn, label);
    if (!result) return;
    accept(result);
    // Callers need their own committed result (created IDs/edit baselines), even
    // when a more recent observation already supplies the visible UI state.
    return result;
  }
  async function refresh() {
    return change(() => window.teachshelf.snapshot(), '资料库已加载');
  }
  async function chooseLibrary(copy: boolean) {
    if (!(await requestSwitch())) return;
    return run(
      async () => {
        const result = await (copy
          ? window.teachshelf.importLibrary()
          : window.teachshelf.openLibrary());
        if (result) {
          accept(result);
          return result;
        }
      },
      copy ? '资料库复制导入完成' : '资料库已打开',
      false,
    );
  }
  function confirm(
    title: string,
    detail: string,
    action = '确认',
    destructive = false,
  ): Promise<boolean> {
    if (confirmResolve) confirmResolve(false);
    confirmRequest.value = { title, detail, action, destructive };
    return new Promise((resolve) => {
      confirmResolve = resolve;
    });
  }
  function confirmDiscard(title: string, detail: string, action = '丢弃修改') {
    return confirm(title, detail, action, true);
  }
  function decide(approved: boolean) {
    confirmRequest.value = null;
    confirmResolve?.(approved);
    confirmResolve = undefined;
  }
  return {
    snapshot,
    settings,
    error,
    status,
    statusText,
    busy,
    reading,
    route,
    folderID,
    selected,
    state,
    materialsByID,
    planOrigin,
    workspaceID,
    setPluginLocations,
    workspaceGuard,
    isCurrentGuard,
    courseID,
    course,
    title,
    confirmRequest,
    navigate,
    homeworkCourse,
    openHomework: (id?: string) => navigate('homework', undefined, undefined, id),
    accept,
    run,
    importTimetable,
    read,
    change,
    refresh,
    chooseLibrary,
    confirm,
    confirmDiscard,
    decide,
    canGoBack,
    canGoForward,
    searchNavigationID,
    registerLeaveGuard,
    registerSwitchGuard,
    requestSwitch,
    requestLeave,
    revealMaterial,
    goBack: () => stepHistory(true),
    goForward: () => stepHistory(false),
  };
});
