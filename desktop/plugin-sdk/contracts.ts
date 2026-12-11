// SPDX-License-Identifier: MIT
/** Versioned, JSON-only boundary shared by the host and plugin management UI. */
export const pluginAPIVersion = 2 as const;
export const supportedPluginAPIVersions = [1, pluginAPIVersion] as const;
export type PluginAPIVersion = (typeof supportedPluginAPIVersions)[number];
export const workbenchPermissions = [
  'ui.pages',
  'ui.theme',
  'ui.motion',
  'ui.layout',
  'ui.navigation',
  'plans.create',
] as const;
export const pluginPermissions = [
  'website.open',
  'timetable.read',
  'timetable.import',
  'storage',
  'materials.selection.read',
  'plans.selection.read',
  ...workbenchPermissions,
] as const;
export type PluginPermission = (typeof pluginPermissions)[number];
export const pluginActionTargets = ['materials', 'plans'] as const;
export type PluginActionTarget = (typeof pluginActionTargets)[number];
export const selectionPermissions = {
  materials: 'materials.selection.read',
  plans: 'plans.selection.read',
} as const satisfies Record<PluginActionTarget, PluginPermission>;
export const pluginActionLimits = {
  declarations: 12,
  selection: 100,
  inputBytes: 256 * 1024,
  resultBytes: 16 * 1024,
} as const;
export interface PluginActionDefinition {
  readonly id: string;
  readonly title: string;
  readonly target: PluginActionTarget;
}
export interface PluginPageDefinition {
  readonly id: string;
  readonly title: string;
}
export interface PluginThemePalette {
  readonly background: string;
  readonly surface: string;
  readonly text: string;
  readonly accent: string;
}
export interface PluginThemeDefinition {
  readonly light: PluginThemePalette;
  readonly dark: PluginThemePalette;
  readonly radius?: number;
}
export interface PluginMotionDefinition {
  /** Milliseconds. The user's reduced-motion preference takes precedence. */
  readonly duration: number;
  readonly easing: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';
}
/** Use page:id for this package or page:plugin-id/page-id for another installed plugin. */
export type PluginLayoutPanel = 'plans' | 'timetable' | `page:${string}`;
export interface PluginLayoutDefinition {
  readonly navigation: 'left' | 'top';
  readonly primary: PluginLayoutPanel;
  readonly secondary?: PluginLayoutPanel;
  readonly tertiary?: PluginLayoutPanel;
}
export interface PluginNavigationDefinition {
  /** Opens the host's plugin management tab from the sidebar shortcuts. */
  readonly target: 'plugin-settings';
}
export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly version: string;
  readonly apiVersion: PluginAPIVersion;
  readonly permissions: readonly PluginPermission[];
  readonly allowedHosts: readonly string[];
  readonly actions?: readonly PluginActionDefinition[];
  readonly pages?: readonly PluginPageDefinition[];
  readonly theme?: PluginThemeDefinition;
  readonly motion?: PluginMotionDefinition;
  readonly layout?: PluginLayoutDefinition;
  readonly navigation?: PluginNavigationDefinition;
}
export interface PluginPolicy {
  enabled: boolean;
  permissions: PluginPermission[];
  hosts: string[];
}
export type PluginStatus =
  'disabled' | 'inactive' | 'activating' | 'active' | 'deactivating' | 'error';
export interface PluginView extends PluginPolicy {
  source?: 'builtin' | 'external';
  publisher?: { name: string; fingerprint: string };
  canRollback?: boolean;
  quarantined?: boolean;
  manifest: PluginManifest;
  status: PluginStatus;
  error?: string;
}

export const pluginPermissionLabels: Record<PluginPermission, string> = {
  'website.open': '打开教学网站',
  'timetable.read': '读取当前网页课表',
  'timetable.import': '确认后导入课表',
  storage: '保存插件独立设置',
  'materials.selection.read': '读取所选资料的基本信息',
  'plans.selection.read': '读取所选计划的基本信息',
  'ui.pages': '显示插件页面',
  'ui.theme': '提供可选主题',
  'ui.motion': '提供可选动效',
  'ui.layout': '提供可选工作台布局',
  'ui.navigation': '添加快捷导航入口',
  'plans.create': '确认后创建学习计划',
};
