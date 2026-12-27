export const toolbarActions = [
  'reminders',
  'update',
  'settings',
  'import',
  'create',
  'schedule',
  'allMaterials',
  'favorites',
  'recent',
  'homework',
  'pendingTasks',
] as const;
export type ToolbarAction = (typeof toolbarActions)[number];
export type ToolbarRequest = ToolbarAction | 'create-course' | 'create-plan' | 'connect-website';
const legacyDefaults: ToolbarAction[] = ['update', 'settings', 'import', 'create'];
const maxActions = 6;
export const defaultToolbarActions: ToolbarAction[] = ['reminders', ...legacyDefaults];
export const toolbarTitles: Record<ToolbarAction, string> = {
  reminders: '提醒',
  update: '刷新当前页面',
  settings: '设置',
  import: '导入资料',
  create: '新建',
  schedule: '计划',
  allMaterials: '全部资料',
  favorites: '收藏',
  recent: '最近打开',
  homework: '作业文件夹',
  pendingTasks: '待完成计划',
};
function validateActions(actions: unknown): ToolbarAction[] {
  if (
    !Array.isArray(actions) ||
    actions.length > maxActions ||
    new Set(actions).size !== actions.length ||
    actions.some((action) => !toolbarActions.includes(action))
  )
    throw new Error('顶栏最多选择六个不同的有效操作');
  return [...actions];
}

// Keep the original action enum readable by Swift and older Teachshell versions.
// A null index distinguishes removing the bell from an untouched legacy toolbar.
export function encodeToolbarSettings(input: unknown, previous?: unknown) {
  const actions = validateActions(input);
  const index = actions.indexOf('reminders');
  return {
    ...(previous as Record<string, unknown> | undefined),
    actions: actions.filter((action) => action !== 'reminders'),
    remindersIndex: index < 0 ? null : index,
  };
}

export function readToolbarActions(input: unknown): ToolbarAction[] {
  if (input === undefined) return [...defaultToolbarActions];
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('顶栏设置无效');
  const settings = input as Record<string, unknown>;
  const actions = validateActions(settings.actions);
  const index = settings.remindersIndex;
  if (
    index === undefined &&
    actions.length === legacyDefaults.length &&
    actions.every((a, i) => a === legacyDefaults[i])
  )
    return [...defaultToolbarActions];
  if (index === undefined || index === null) return actions;
  if (
    typeof index !== 'number' ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= maxActions ||
    actions.includes('reminders')
  )
    throw new Error('提醒按钮位置无效');
  // Older Teachshell builds preserve unknown fields when editing actions. If a
  // previously valid position no longer fits, keep their layout accessible.
  if (actions.length < maxActions && index <= actions.length) actions.splice(index, 0, 'reminders');
  return actions;
}
