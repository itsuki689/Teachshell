// SPDX-License-Identifier: MIT
import { workbenchPermissions } from './contracts.ts';
import type {
  PluginAPIVersion,
  PluginLayoutDefinition,
  PluginLayoutPanel,
  PluginManifest,
  PluginMotionDefinition,
  PluginNavigationDefinition,
  PluginPageDefinition,
  PluginThemeDefinition,
  PluginThemePalette,
} from './contracts.ts';

function fields(
  value: unknown,
  allowed: readonly string[],
  label: string,
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    throw new Error('插件' + label + '声明无效');
  return value as Record<string, unknown>;
}
function integer(value: unknown, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max)
    throw new Error(label + '必须是 0 至 ' + max + ' 的整数');
  return value;
}
const pageID = /^[a-z][a-z0-9-]{0,63}$/;
function pages(value: unknown): readonly PluginPageDefinition[] {
  if (!Array.isArray(value) || !value.length || value.length > 12)
    throw new Error('每个插件可声明 1 至 12 个页面');
  const ids = new Set<string>();
  return Object.freeze(
    value.map((item) => {
      const { id, title } = fields(item, ['id', 'title'], '页面');
      if (typeof id !== 'string' || !pageID.test(id) || ids.has(id))
        throw new Error('插件页面 ID 无效或重复');
      if (
        typeof title !== 'string' ||
        !title ||
        title.trim() !== title ||
        title.length > 80 ||
        /[\x00-\x1f\x7f]/.test(title)
      )
        throw new Error('插件页面名称无效');
      ids.add(id);
      return Object.freeze({ id, title });
    }),
  );
}
function color(value: unknown): string {
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value))
    throw new Error('主题颜色须使用 #RRGGBB');
  return value;
}
function palette(value: unknown): PluginThemePalette {
  const v = fields(value, ['background', 'surface', 'text', 'accent'], '配色');
  return Object.freeze({
    background: color(v.background),
    surface: color(v.surface),
    text: color(v.text),
    accent: color(v.accent),
  });
}
function theme(value: unknown): PluginThemeDefinition {
  const v = fields(value, ['light', 'dark', 'radius'], '主题');
  return Object.freeze({
    light: palette(v.light),
    dark: palette(v.dark),
    ...(v.radius === undefined ? {} : { radius: integer(v.radius, 24, '主题圆角') }),
  });
}
function motion(value: unknown): PluginMotionDefinition {
  const { duration, easing } = fields(value, ['duration', 'easing'], '动效');
  if (
    easing !== 'linear' &&
    easing !== 'ease-in' &&
    easing !== 'ease-out' &&
    easing !== 'ease-in-out'
  )
    throw new Error('插件动效曲线无效');
  return Object.freeze({ duration: integer(duration, 1200, '动效时长'), easing });
}
function panel(
  value: unknown,
  ownPages: readonly PluginPageDefinition[],
  pluginID: string,
): PluginLayoutPanel {
  if (value === 'plans' || value === 'timetable') return value;
  if (typeof value !== 'string' || !value.startsWith('page:')) throw new Error('插件布局面板无效');
  const reference = value.slice(5).split('/');
  const local = reference.length === 1;
  const [owner, id] = local ? [pluginID, reference[0]] : reference;
  if (
    reference.length > 2 ||
    !/^[a-z][a-z0-9-]{1,79}$/.test(owner) ||
    !pageID.test(id) ||
    (owner === pluginID && !ownPages.some((page) => page.id === id))
  )
    throw new Error('插件布局引用的页面无效');
  return `page:${value.slice(5)}`;
}
function layout(
  value: unknown,
  ownPages: readonly PluginPageDefinition[],
  pluginID: string,
): PluginLayoutDefinition {
  const v = fields(value, ['navigation', 'primary', 'secondary', 'tertiary'], '布局');
  if (v.navigation !== 'left' && v.navigation !== 'top') throw new Error('插件布局导航位置无效');
  const primary = panel(v.primary, ownPages, pluginID);
  const secondary = v.secondary === undefined ? undefined : panel(v.secondary, ownPages, pluginID);
  const tertiary = v.tertiary === undefined ? undefined : panel(v.tertiary, ownPages, pluginID);
  const panels = [primary, secondary, tertiary].filter((p) => p !== undefined);
  if (
    (tertiary && !secondary) ||
    new Set(panels).size !== panels.length ||
    panels.filter((p) => p.startsWith('page:')).length > 1
  )
    throw new Error('布局需要连续且互异的面板，最多可嵌入一个插件页面');
  return Object.freeze({
    navigation: v.navigation,
    primary,
    ...(secondary && { secondary }),
    ...(tertiary && { tertiary }),
  });
}
function navigation(value: unknown): PluginNavigationDefinition {
  const { target } = fields(value, ['target'], '导航');
  if (target !== 'plugin-settings') throw new Error('插件导航目标无效');
  return Object.freeze({ target });
}
export function validateWorkbench(
  value: Record<string, unknown>,
  version: PluginAPIVersion,
  permissions: readonly string[],
  pluginID: string,
): Pick<PluginManifest, 'pages' | 'theme' | 'motion' | 'layout' | 'navigation'> {
  const keys = ['pages', 'theme', 'motion', 'layout', 'navigation'] as const;
  if (
    version === 1 &&
    (keys.some((key) => Object.hasOwn(value, key)) ||
      workbenchPermissions.some((permission) => permissions.includes(permission)))
  )
    throw new Error('工作台能力需要插件 API v2');
  for (const key of keys) {
    if (Object.hasOwn(value, key) !== permissions.includes('ui.' + key))
      throw new Error('插件声明 ' + key + ' 与权限 ui.' + key + ' 必须配对');
  }
  if (permissions.includes('plans.create') && !permissions.includes('ui.pages'))
    throw new Error('创建计划权限需要插件页面');
  const declared = Object.hasOwn(value, 'pages') ? pages(value.pages) : undefined;
  return {
    ...(declared && { pages: declared }),
    ...(Object.hasOwn(value, 'theme') && { theme: theme(value.theme) }),
    ...(Object.hasOwn(value, 'motion') && { motion: motion(value.motion) }),
    ...(Object.hasOwn(value, 'layout') && {
      layout: layout(value.layout, declared ?? [], pluginID),
    }),
    ...(Object.hasOwn(value, 'navigation') && { navigation: navigation(value.navigation) }),
  };
}
