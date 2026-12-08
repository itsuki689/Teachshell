// SPDX-License-Identifier: MIT
/** Versioned, JSON-only boundary shared by the host and plugin management UI. */
export const pluginAPIVersion = 1 as const;
export const pluginPermissions = [
  'website.open',
  'timetable.read',
  'timetable.import',
  'storage',
  'materials.selection.read',
  'plans.selection.read',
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
export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly version: string;
  readonly apiVersion: typeof pluginAPIVersion;
  readonly permissions: readonly PluginPermission[];
  readonly allowedHosts: readonly string[];
  readonly actions?: readonly PluginActionDefinition[];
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
};
