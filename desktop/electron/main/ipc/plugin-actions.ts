import { z } from 'zod';
import {
  pluginActionLimits,
  pluginActionTargets,
  selectionPermissions,
} from '../../../plugin-sdk/contracts.ts';
import type { PluginActionChoice } from '../../../shared/plugin-actions.ts';
import type { Snapshot } from '../../../shared/api.ts';
import type { PluginHost } from '../../services/plugins/host.ts';
import type { InstalledPluginPackage } from '../../services/plugins/packages.ts';
import type { ExternalPluginRuntime } from '../../services/plugins/external-runtime.ts';
import { selectionInput } from '../../services/plugins/selection.ts';
import { schemas } from '../validation.ts';
import { workspaceGuard, type IPCContext } from './context.ts';

export function registerPluginActionIPC(
  { handle, getRepository, isUnavailable }: IPCContext,
  current: () => {
    host?: PluginHost;
    packages: ReadonlyMap<string, InstalledPluginPackage>;
    runtimes: ReadonlyMap<string, ExternalPluginRuntime>;
  },
) {
  const targetSchema = z.enum(pluginActionTargets);
  handle('listPluginActions', z.tuple([targetSchema]), (target) => {
    const { host, packages } = current();
    const choices: PluginActionChoice[] = [];
    if (!host) return choices;
    for (const pkg of packages.values()) {
      const declared = pkg.manifest.actions?.filter((action) => action.target === target);
      if (!declared?.length) continue;
      try {
        host.check(pkg.manifest.id, selectionPermissions[target]);
      } catch {
        continue;
      }
      for (const action of declared)
        choices.push({
          ...action,
          pluginID: pkg.manifest.id,
          pluginName: pkg.manifest.name,
          packageDigest: pkg.digest,
        });
    }
    return choices;
  });
  const request = z
    .object({
      pluginID: z.string().min(1).max(80),
      packageDigest: z.string().regex(/^[a-f0-9]{64}$/),
      actionID: z.string().min(1).max(64),
      target: targetSchema,
      ids: z.array(schemas.id).min(1).max(pluginActionLimits.selection),
      guard: workspaceGuard.extend({ workspaceID: schemas.id }).strict(),
    })
    .strict();
  handle(
    'runPluginAction',
    z.tuple([request]),
    async ({ pluginID, packageDigest, actionID, target, ids, guard }) => {
      const { host, packages, runtimes } = current();
      const pkg = packages.get(pluginID),
        runtime = runtimes.get(pluginID),
        repo = getRepository();
      const action = pkg?.manifest.actions?.find((a) => a.id === actionID && a.target === target);
      if (!host || !runtime || !action || pkg?.digest !== packageDigest)
        throw new Error('插件操作已变化，请重新打开菜单');
      function checkSnapshot(snapshot: Snapshot) {
        if (
          isUnavailable() ||
          repo !== getRepository() ||
          current().host !== host ||
          snapshot.workspaceID !== guard.workspaceID ||
          snapshot.root !== guard.root ||
          snapshot.revision !== guard.revision
        )
          throw new Error('资料库或所选条目已变化，请重新选择');
      }
      const permission = selectionPermissions[target];
      host.check(pluginID, permission);
      const selected = repo.snapshot();
      checkSnapshot(selected);
      const input = selectionInput(action, selected.state, ids);
      return host.run(pluginID, permission, async (lease) => {
        checkSnapshot(await repo.sync());
        host.assertLease(lease, permission);
        const text = await runtime.runAction(input);
        checkSnapshot(await repo.sync());
        return text;
      });
    },
  );
}
