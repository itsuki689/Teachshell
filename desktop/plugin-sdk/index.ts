// SPDX-License-Identifier: MIT
/** Manifest validation and lifecycle contracts for host-bundled plugins. */
import { validateWorkbench } from './workbench.ts';
import {
  pluginActionLimits,
  pluginActionTargets,
  pluginAPIVersion,
  pluginPermissions,
  selectionPermissions,
} from './contracts.ts';
import type {
  JsonValue,
  PluginActionDefinition,
  PluginManifest,
  PluginPermission,
  PluginPolicy,
} from './contracts.ts';
export * from './contracts.ts';

export interface PluginContext {
  readonly permissions?: readonly PluginPermission[];
  readonly signal: AbortSignal;
  readonly storage: {
    get(key: string): Promise<JsonValue | undefined>;
    set(key: string, value: JsonValue): Promise<void>;
    delete(key: string): Promise<void>;
  };
  /** Resources are released in reverse registration order on disable, failure or workspace close. */
  onDispose(dispose: () => void | Promise<void>): void;
}
export interface PluginDefinition {
  readonly manifest: PluginManifest;
  /** Host-shipped compatibility defaults, recorded once; upgrades never add grants automatically. */
  readonly defaultPolicy?: PluginPolicy;
  activate?(context: PluginContext): void | Promise<void>;
  deactivate?(): void | Promise<void>;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  if (Object.keys(value).some((key) => !keys.includes(key)))
    throw new Error('插件声明含有未知字段');
}
function strings(value: unknown, limit = 64): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= limit &&
    value.every((v) => typeof v === 'string') &&
    new Set(value).size === value.length
  );
}
function validateActions(value: unknown, permissions: string[]) {
  if (!Array.isArray(value) || value.length > pluginActionLimits.declarations)
    throw new Error('插件操作数量无效');
  const ids = new Set<string>();
  return Object.freeze(
    value.map((item): PluginActionDefinition => {
      if (!object(item)) throw new Error('插件操作声明无效');
      exactKeys(item, ['id', 'title', 'target']);
      const { id, title, target } = item;
      if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(id) || ids.has(id))
        throw new Error('插件操作 ID 无效或重复');
      if (
        typeof title !== 'string' ||
        !title.trim() ||
        title !== title.trim() ||
        title.length > 80 ||
        /[\u0000-\u001f\u007f]/.test(title)
      )
        throw new Error('插件操作名称无效');
      if (
        (target !== 'materials' && target !== 'plans') ||
        !permissions.includes(selectionPermissions[target])
      )
        throw new Error('插件操作必须声明对应的选择读取权限');
      ids.add(id);
      return Object.freeze({ id, title, target });
    }),
  );
}
export function validatePluginManifest(value: unknown): PluginManifest {
  if (!object(value)) throw new Error('插件声明无效');
  if (value.apiVersion !== 1 && value.apiVersion !== pluginAPIVersion)
    throw new Error('插件 API 版本不兼容，当前宿主支持 v1 和 v2');
  exactKeys(value, [
    'id',
    'name',
    'description',
    'version',
    'apiVersion',
    'permissions',
    'allowedHosts',
    'actions',
    'pages',
    'theme',
    'motion',
    'layout',
    'navigation',
  ]);
  if (typeof value.id !== 'string' || !/^[a-z][a-z0-9-]{1,79}$/.test(value.id))
    throw new Error('插件 ID 无效');
  if (
    typeof value.name !== 'string' ||
    !value.name.trim() ||
    value.name.length > 100 ||
    typeof value.description !== 'string' ||
    !value.description.trim() ||
    value.description.length > 2000
  )
    throw new Error('插件名称或说明无效');
  if (
    typeof value.version !== 'string' ||
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[a-zA-Z0-9.-]+)?$/.test(value.version)
  )
    throw new Error('插件版本必须是语义版本号');
  if (
    !strings(value.permissions) ||
    value.permissions.some((p) => !pluginPermissions.includes(p as any))
  )
    throw new Error('插件请求了未知或重复权限');
  if (
    !strings(value.allowedHosts) ||
    value.allowedHosts.some(
      (host) =>
        host.length > 253 ||
        !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host) ||
        new URL('https://' + host).hostname !== host,
    )
  )
    throw new Error('插件必须声明精确 HTTPS 域名');
  const actions =
    value.actions === undefined ? undefined : validateActions(value.actions, value.permissions);
  for (const target of pluginActionTargets) {
    if (
      value.permissions.includes(selectionPermissions[target]) &&
      !actions?.some((action) => action.target === target)
    )
      throw new Error('选择读取权限必须对应已声明的插件操作');
  }
  return Object.freeze({
    id: value.id,
    name: value.name,
    description: value.description,
    version: value.version,
    apiVersion: value.apiVersion,
    permissions: Object.freeze([...value.permissions]) as PluginManifest['permissions'],
    allowedHosts: Object.freeze([...value.allowedHosts]),
    ...(actions === undefined ? {} : { actions }),
    ...validateWorkbench(value, value.apiVersion, value.permissions, value.id),
  });
}
export function validatePluginPolicy(value: unknown, manifest: PluginManifest): PluginPolicy {
  if (!object(value)) throw new Error('插件权限设置无效');
  exactKeys(value, ['enabled', 'permissions', 'hosts']);
  if (typeof value.enabled !== 'boolean' || !strings(value.permissions) || !strings(value.hosts))
    throw new Error('插件权限设置无效');
  if (
    value.permissions.some((permission) => !manifest.permissions.includes(permission as any)) ||
    value.hosts.some((host) => !manifest.allowedHosts.includes(host))
  )
    throw new Error('不能授予插件未声明的权限或域名');
  return {
    enabled: value.enabled,
    permissions: [...value.permissions] as PluginPolicy['permissions'],
    hosts: [...value.hosts],
  };
}
export function definePlugin(definition: PluginDefinition): PluginDefinition {
  const manifest = validatePluginManifest(definition.manifest);
  if (
    (definition.activate !== undefined && typeof definition.activate !== 'function') ||
    (definition.deactivate !== undefined && typeof definition.deactivate !== 'function')
  )
    throw new Error('插件生命周期函数无效');
  const defaultPolicy =
    definition.defaultPolicy === undefined
      ? undefined
      : validatePluginPolicy(definition.defaultPolicy, manifest);
  return Object.freeze({
    manifest,
    ...(defaultPolicy
      ? {
          defaultPolicy: Object.freeze({
            ...defaultPolicy,
            permissions: Object.freeze(defaultPolicy.permissions),
            hosts: Object.freeze(defaultPolicy.hosts),
          }) as unknown as PluginPolicy,
        }
      : {}),
    ...(definition.activate ? { activate: definition.activate } : {}),
    ...(definition.deactivate ? { deactivate: definition.deactivate } : {}),
  });
}
