import { pluginActionLimits, type PluginActionDefinition } from '../plugin-sdk/contracts.ts';
import type { WorkspaceGuard } from './api.ts';

export interface PluginActionChoice extends PluginActionDefinition {
  pluginID: string;
  pluginName: string;
  packageDigest: string;
}
export interface PluginActionRequest {
  pluginID: string;
  packageDigest: string;
  actionID: string;
  target: PluginActionDefinition['target'];
  ids: string[];
  guard: WorkspaceGuard & { workspaceID: string };
}

export function actionResultText(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length > pluginActionLimits.resultBytes ||
    !value.trim() ||
    new TextEncoder().encode(value).byteLength > pluginActionLimits.resultBytes
  )
    throw new Error('插件操作必须返回 16 KiB 以内的非空纯文本');
  return value;
}
