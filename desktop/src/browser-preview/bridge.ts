import type { DesktopAPI, LibraryEntry, Snapshot, WorkspaceGuard } from '../../shared/api';
import { validateAppearancePatch } from '../../shared/appearance';
import { reorderCourses } from '../../shared/course-order';
import { requiredText, swiftNow, type LibraryState } from '../../shared/model';
import {
  changePlanStatus,
  removeAdvancedPlan,
  saveAdvancedPlan,
  setPlanOccurrenceTime,
  unlinkPlanMaterials,
} from '../../shared/plan-mutations';
import { upcomingReminders } from '../../shared/reminders';
import { quickPlanValues } from '../../shared/schedule-quick-add';
import { encodeToolbarSettings } from '../../shared/toolbar';
import { buildSearchIndex, searchIndexes } from '../../shared/workspace-search';
import { newID, sampleLibrary } from './samples';

const subscribe = () => () => {};
const desktopOnly = async () => {
  throw new Error('此操作需要桌面版。浏览器预览只使用临时示例数据。');
};

// A single tab owns the fixtures. No filesystem paths, HTTP IPC listener or Electron imports.
export function createPreviewAPI(empty = false): DesktopAPI {
  const library: LibraryEntry = {
    id: newID(),
    name: '浏览器预览（刷新重置）',
    kind: 'general',
    root: 'preview://library',
  };
  const libraryData = sampleLibrary(empty);
  let state = libraryData.state;
  let sequence = 0,
    revision = 1;
  let previousTasks: LibraryState['tasks'] | undefined;
  const launched = Date.now();
  function snapshot(): Snapshot {
    return {
      state: structuredClone(state),
      sequence: ++sequence,
      revision: String(revision),
      root: library.root,
      workspaceID: library.id,
      warnings: [],
      canUndoPlan: !!previousTasks,
    };
  }
  function change(edit: (draft: LibraryState) => void, expected?: WorkspaceGuard, plan = false) {
    if (expected && (expected.root !== library.root || expected.revision !== String(revision)))
      throw new Error('示例资料已更新，请刷新后重试。');
    const draft = structuredClone(state);
    edit(draft);
    if (plan) previousTasks = state.tasks;
    state = draft;
    revision++;
    return snapshot();
  }
  function entry<T extends { id: string }>(items: T[], id: string) {
    const target = items.find((item) => item.id === id);
    if (!target) throw new Error('示例记录不存在');
    return target;
  }
  const api: Partial<DesktopAPI> = {
    snapshot: async () => snapshot(),
    sync: async () => snapshot(),
    listLibraries: async () => [{ ...library }],
    searchLibraries: async (_, scope, request) =>
      searchIndexes(
        [{ index: buildSearchIndex(state), libraryID: scope === 'all' ? library.id : undefined }],
        request,
      ),
    settings: async () => ({
      ai: { baseURL: '', model: '', reasoningDisabled: false, hasKey: false },
      mcp: { enabled: false, port: 8765 },
      theme: 'system',
    }),
    appInfo: async () => ({
      name: 'Teachshell',
      version: '浏览器预览',
      commit: 'preview',
      builtAt: '',
      executable: '浏览器',
      packaged: false,
    }),
    dataUpgradeStatus: async () => undefined,
    backupHistory: async () => ({}),
    chatHistory: async () => [],
    listHomework: async (courseID, relative = '') => ({
      courseID,
      relative,
      root: 'preview://homework',
      mounted: false,
      entries: [],
    }),
    listPlugins: async () => [],
    listPluginPages: async () => [],
    listPluginActions: async () => [],
    listWebsiteAdapters: async () => [],
    websiteLoginStatus: async () => ({
      enabled: false,
      status: '浏览器预览不连接教学网站',
      hasIssue: false,
      loginState: 'unknown',
      canProbe: false,
    }),
    scheduleLaunchedAt: async () => launched,
    onChanged: subscribe,
    onMenu: subscribe,
    onChat: subscribe,
    onWebsiteLogin: subscribe,
    onOpenReminder: subscribe,
    onScrollPhase: subscribe,
    onScrollContact: subscribe,
    onPluginsChanged: subscribe,
    createCourse: async (input) =>
      change((draft) => {
        draft.courses.push({
          id: newID(),
          name: requiredText(input.name),
          teacher: input.teacher ?? '',
          semester: input.semester ?? '',
          colorHex: input.colorHex ?? draft.accentColor,
          isArchived: false,
        });
      }),
    updateCourse: async (id, patch) =>
      change((draft) => Object.assign(entry(draft.courses, id), patch)),
    reorderCourse: async (id, before, visible, guard) =>
      change((draft) => reorderCourses(draft, id, before, visible), guard),
    createFolder: async (input) =>
      change((draft) =>
        draft.materialFolders.push({ ...input, id: newID(), createdAt: swiftNow() }),
      ),
    updateFolder: async (id, patch) =>
      change((draft) => Object.assign(entry(draft.materialFolders, id), patch)),
    updateMaterial: async (id, { filename, ...patch }) =>
      change((draft) => {
        const item = entry(draft.materials, id);
        Object.assign(item, patch);
        if (filename) item.originalName = filename;
      }),
    removeMaterials: async (ids) => {
      const result = change((draft) => {
        const removed = new Set(ids);
        draft.materials = draft.materials.filter((item) => !removed.has(item.id));
        unlinkPlanMaterials(draft.tasks, removed);
      });
      previousTasks = undefined;
      return { ...result, canUndoPlan: false };
    },
    moveMaterials: async (ids, courseID, folderID) =>
      change((draft) => {
        for (const id of ids) Object.assign(entry(draft.materials, id), { courseID, folderID });
      }),
    listMaterialVersions: async (id) => ({
      sourcePath: entry(state.materials, id).storedPath,
      versions: [],
      revision: String(revision),
      proposalID: newID(),
    }),
    thumbnailMaterial: async (id) => {
      const file = libraryData.files.get(id);
      return file?.startsWith('data:image/png') ? file : null;
    },
    quickLookMaterial: async () => false,
    previewMaterial: async (id) => {
      const name = entry(state.materials, id).originalName;
      const file = libraryData.files.get(id);
      if (!file) throw new Error('找不到示例资料。');
      if (file.startsWith('data:image/png')) return { name, mime: 'image/png', url: file };
      return { name, mime: 'text/plain', url: '', markdown: file };
    },
    saveAppearance: async (input, guard) =>
      change((draft) => Object.assign(draft, validateAppearancePatch(input)), guard),
    saveToolbarSettings: async (actions, guard) =>
      change((draft) => {
        draft.toolbarSettings = encodeToolbarSettings(actions, draft.toolbarSettings);
      }, guard),
    reminderStatus: async () => ({
      supported: false,
      status: '浏览器预览不会发送通知',
      upcoming: upcomingReminders(state),
      ruleStatus: {},
    }),
    saveReminders: async (settings, guard) =>
      change((draft) => {
        draft.reminders = structuredClone(settings);
      }, guard),
    savePlan: async (input, scope, original, expected) =>
      change(
        (draft) => saveAdvancedPlan(draft, input, scope, original),
        expected ? { root: library.root, revision: expected } : undefined,
        true,
      ),
    setPlanOccurrenceTime: async (id, original, day, range, guard) =>
      change((draft) => setPlanOccurrenceTime(draft, id, original, day, range), guard, true),
    setPlanStatus: async (id, action, scope, original, guard) =>
      change((draft) => changePlanStatus(draft, id, action, scope, original), guard, true),
    saveQuickPlanCreation: async (enabled, guard) =>
      change((draft) => {
        draft.allowQuickPlans = enabled;
      }, guard),
    createQuickPlan: async (input, guard) =>
      change((draft) => saveAdvancedPlan(draft, quickPlanValues(input)), guard, true),
    deletePlan: async (id, scope, original) =>
      change((draft) => removeAdvancedPlan(draft, id, scope, original), undefined, true),
    deleteTasks: async (ids, guard) =>
      change(
        (draft) => {
          for (const id of ids) removeAdvancedPlan(draft, id);
        },
        guard,
        true,
      ),
    undoPlanChange: async (guard) => {
      const result = change((draft) => {
        if (!previousTasks) throw new Error('暂无可撤销的计划修改');
        draft.tasks = previousTasks;
      }, guard);
      previousTasks = undefined;
      return { ...result, canUndoPlan: false };
    },
  };
  // Reject unimplemented native capabilities instead of reporting a successful save or export.
  return new Proxy(api, {
    get(target, key) {
      return Reflect.get(target, key) ?? desktopOnly;
    },
  }) as DesktopAPI;
}
