import type { PluginDefinition, PluginPermission } from '../../../plugin-sdk/index.ts';
import { websiteAdapters } from '../website/adapters/index.ts';

/** Existing NJU functionality keeps its initial grants; later additions require opt-in. */
const compatibleIDs = new Set(['nju-teaching', 'nju-undergraduate-timetable']);
export const builtinPlugins: PluginDefinition[] = websiteAdapters.all().map((adapter) => {
  const permissions: PluginPermission[] =
    adapter.kind === 'timetable'
      ? ['website.open', 'timetable.read', 'timetable.import']
      : ['website.open'];
  return {
    manifest: {
      id: adapter.id,
      name: adapter.name,
      description: adapter.description,
      version: '1.0.0',
      apiVersion: 1,
      permissions,
      allowedHosts: [...adapter.allowedHosts],
    },
    defaultPolicy: compatibleIDs.has(adapter.id)
      ? { enabled: true, permissions: [...permissions], hosts: [...adapter.allowedHosts] }
      : { enabled: false, permissions: [], hosts: [] },
  };
});

export const reservedPluginIDs = [
  ...builtinPlugins.map((plugin) => plugin.manifest.id),
  'teaching',
  'timetable',
];
