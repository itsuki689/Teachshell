import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { app, dialog } from 'electron';
import { z } from 'zod';
import { storePortablePath } from '../../services/storage/portable.ts';
import { digest } from '../../services/storage/atomic.ts';
import { WebsiteBrowser } from '../../services/website/browser.ts';
import {
  websiteAdapters as builtinWebsiteAdapters,
  loginAdapterID,
} from '../../services/website/adapters/index.ts';
import { PluginHost } from '../../services/plugins/host.ts';
import type { PluginLease } from '../../services/plugins/host.ts';
import { builtinPlugins, reservedPluginIDs } from '../../services/plugins/builtins.ts';
import { PluginPackageStore } from '../../services/plugins/packages.ts';
import type { InstalledPluginPackage } from '../../services/plugins/packages.ts';
import { ExternalPluginRuntime } from '../../services/plugins/external-runtime.ts';
import { WebsiteAdapterRegistry } from '../../services/website/adapters/registry.ts';
import type { PluginView } from '../../../shared/plugins.ts';
import { pluginPermissions } from '../../../shared/plugins.ts';
import type { WebsiteResult } from '../../../shared/api.ts';
import { none, type IPCContext, type WorkspaceAccess } from './context.ts';
import { registerPluginActionIPC } from './plugin-actions.ts';
import { registerPluginPageIPC } from './plugin-pages.ts';

export function createPluginWorkspace({
  getRepository,
  isUnavailable,
  isQuitting,
  setSwitching,
  post,
  portableRoot,
}: WorkspaceAccess & {
  isQuitting(): boolean;
  setSwitching(value: boolean): void;
  post(name: string, value: unknown): void;
  portableRoot?: string;
}) {
  let websiteAction: Promise<unknown> | undefined;
  async function runWebsiteAction(fn: () => unknown) {
    if (websiteAction) throw new Error('教学网站操作正在进行，请稍候');
    const task = Promise.resolve().then(fn);
    websiteAction = task;
    try {
      return await task;
    } finally {
      if (websiteAction === task) websiteAction = undefined;
    }
  }
  let website: WebsiteBrowser;
  let plugins: PluginHost | undefined;
  let closePluginPage: ((id: string) => Promise<void>) | undefined;
  let websiteAdapters = builtinWebsiteAdapters;
  let packageStore: PluginPackageStore | undefined;
  let externalPackages = new Map<string, InstalledPluginPackage>();
  let actionRuntimes = new Map<string, ExternalPluginRuntime>();
  let quarantinedPackages = new Map<string, string>();
  let packageAction = false;
  let packageCommit: Promise<void> | undefined;
  function pluginViews(): PluginView[] {
    const healthy = pluginHost()
      .list()
      .map((view): PluginView => {
        const installed = externalPackages.get(view.manifest.id);
        return installed
          ? {
              ...view,
              source: 'external',
              publisher: { name: installed.publisher.name, fingerprint: installed.fingerprint },
              canRollback: !!installed.rollbackVersion,
            }
          : { ...view, source: 'builtin' };
      });
    return [
      ...healthy,
      ...[...quarantinedPackages].map(([id, error]): PluginView => ({
        manifest: {
          id,
          name: id,
          description: '安装包未通过安全校验',
          version: '0.0.0',
          apiVersion: 1,
          permissions: [],
          allowedHosts: [],
        },
        enabled: false,
        permissions: [],
        hosts: [],
        status: 'error',
        error,
        source: 'external',
        quarantined: true,
      })),
    ];
  }
  let websiteSessionRevision = 0;
  function pluginHost() {
    if (!plugins) throw new Error('插件服务暂不可用，请检查资料库警告后重新打开应用');
    return plugins;
  }
  const closingWebsites = new WeakMap<WebsiteBrowser, Promise<void>>();
  function closeWebsite() {
    const current = website;
    if (!current) return Promise.resolve();
    let operation = closingWebsites.get(current);
    if (!operation) {
      const host = plugins;
      operation = current.flushLogin().finally(async () => {
        try {
          await host?.close();
        } finally {
          await current.close();
        }
      });
      closingWebsites.set(current, operation);
    }
    return operation;
  }
  const proposals = new Map<
    string,
    {
      result: WebsiteResult;
      root: string;
      workspaceID: string;
      revision: string;
      created: number;
      host: PluginHost;
      lease: PluginLease;
    }
  >();
  async function setupWebsite() {
    websiteSessionRevision++;
    const repo = getRepository();
    const hostWorkspace = repo.workspaceID;
    let initializing = true;
    let host: PluginHost | undefined;
    let instance: WebsiteBrowser | undefined;
    const directory = path.join(
      app.getPath('userData'),
      'Plugins',
      digest(storePortablePath(repo.root, portableRoot)),
    );
    packageStore = undefined;
    externalPackages = new Map();
    quarantinedPackages = new Map();
    try {
      packageStore = await PluginPackageStore.open({
        directory: path.join(directory, 'packages'),
        reservedIDs: reservedPluginIDs,
      });
      const installed = await packageStore.list();
      quarantinedPackages = new Map((installed.rejected ?? []).map((p) => [p.id, p.error]));
      for (const warning of installed.warnings) repo.warnings.push(warning);
      externalPackages = new Map(installed.packages.map((p) => [p.manifest.id, p]));
    } catch (error) {
      packageStore = undefined;
      repo.warnings.push('第三方插件包未能安全加载，内置功能仍可使用：' + String(error));
    }
    const registry = new WebsiteAdapterRegistry([
      ...builtinWebsiteAdapters.all(),
      ...[...externalPackages.values()].flatMap((p) =>
        p.adapter
          ? [
              {
                id: p.manifest.id,
                name: p.manifest.name,
                description: p.manifest.description,
                ...p.adapter,
                allowedHosts: p.manifest.allowedHosts,
                parser: 'external-plugin.js',
              },
            ]
          : [],
      ),
    ]);
    websiteAdapters = registry;
    const runtimes = new Map(
      [...externalPackages.values()].map((p) => [
        p.manifest.id,
        new ExternalPluginRuntime({
          id: p.manifest.id,
          code: p.code,
          preloadPath: path.join(__dirname, 'external-plugin-preload.cjs'),
          onFailure: (error) => {
            if (
              host &&
              plugins === host &&
              host.list().find((v) => v.manifest.id === p.manifest.id)?.status === 'active'
            )
              void host.reportFailure(p.manifest.id, error).catch(() => {});
          },
        }),
      ]),
    );
    try {
      host = await PluginHost.open({
        directory,
        workspaceID: repo.workspaceID,
        definitions: [
          ...builtinPlugins,
          ...[...externalPackages.values()].map((p) => ({
            manifest: p.manifest,
            activate: (context: import('../../../plugin-sdk/index.ts').PluginContext) =>
              runtimes.get(p.manifest.id)!.activate(context),
            deactivate: () => runtimes.get(p.manifest.id)!.deactivate(),
          })),
        ],
        onInvalidate: async (id) => {
          websiteSessionRevision++;
          if (plugins === host) await closePluginPage?.(id);
          for (const [key, proposal] of proposals)
            if (proposal.host === host && proposal.result.adapterID === id) proposals.delete(key);
          if (registry.all().some((adapter) => adapter.id === id))
            await instance?.deactivateAdapter(id);
        },
        onChanged: () => {
          // Workspace and package changes publish their final catalog after IPC reopens.
          if (host && plugins === host && !isUnavailable()) post('plugins-changed', null);
        },
      });
    } catch (error) {
      repo.warnings.push('插件授权未能安全加载，插件已暂停：' + String(error));
    }
    plugins = host;
    actionRuntimes = runtimes;
    instance = new WebsiteBrowser(
      path.join(__dirname, 'website-scripts'),
      digest(storePortablePath(repo.root, portableRoot)).slice(0, 16),
      {
        onLoginState: (status) => {
          if (website === instance && !isQuitting()) {
            post('website-login', status);
          }
        },
      },
      registry,
      {
        check: (id, permission, url) => {
          if (
            !host ||
            plugins !== host ||
            getRepository() !== repo ||
            repo.workspaceID !== hostWorkspace ||
            (!initializing && isUnavailable())
          )
            throw new Error('插件资料库会话已失效');
          host.check(id, permission, url);
        },
      },
      new Map(
        [...externalPackages.values()]
          .filter((p) => p.adapter)
          .map((p) => [
            p.manifest.id,
            (html: string, url: string) =>
              runtimes.get(p.manifest.id)!.parseTimetable({ html, url }),
          ]),
      ),
    );
    website = instance;
    try {
      if (host) {
        try {
          host.check(
            loginAdapterID,
            'website.open',
            websiteAdapters.resolve(loginAdapterID).entryURL,
          );
        } catch {
          return;
        }
        // Normal startup restore remains compatible; disabled plugins never restore a saved login.
        await host.run(
          loginAdapterID,
          'website.open',
          () => instance!.prepareLogin(),
          websiteAdapters.resolve(loginAdapterID).entryURL,
        );
      }
    } finally {
      initializing = false;
    }
  }
  function importProposal(proposalID: string) {
    const repo = getRepository();
    const proposal = proposals.get(proposalID);
    if (!proposal || !proposal.result.adapterID) throw new Error('课表预览已过期');
    const host = pluginHost();
    const guard = () => {
      if (
        plugins !== host ||
        proposal.host !== host ||
        getRepository() !== repo ||
        proposal.root !== repo.root ||
        proposal.workspaceID !== repo.workspaceID ||
        proposals.get(proposalID) !== proposal ||
        Date.now() - proposal.created > 15 * 60000
      )
        throw new Error('课表预览已过期，请重新读取');
      host.assertLease(proposal.lease, 'timetable.import', proposal.result.url);
      if (repo.snapshot().revision !== proposal.revision)
        throw new Error('资料库已变化，请重新读取课表预览');
    };
    guard();
    return host.run(
      proposal.result.adapterID,
      'timetable.import',
      async (lease) => {
        const result = await repo.withMutationGuard(
          () => {
            guard();
            host.assertLease(lease, 'timetable.import', proposal.result.url);
          },
          () => repo.importTimetable(proposal.result.data),
        );
        proposals.delete(proposalID);
        return result;
      },
      proposal.result.url,
    );
  }
  function registerIPC(context: IPCContext) {
    const { handle, mainWindow } = context;
    const currentPlugins = () => ({
      host: plugins,
      packages: externalPackages,
      runtimes: actionRuntimes,
    });
    registerPluginActionIPC(context, currentPlugins);
    closePluginPage = registerPluginPageIPC(context, currentPlugins);
    const handleWebsite: typeof handle = (name, schema, fn) =>
      handle(name, schema, (...args) => runWebsiteAction(() => fn(...args)));
    handle('websiteLoginStatus', none, () => website.loginStatus());
    handleWebsite('rememberWebsiteLogin', z.tuple([z.boolean()]), (enabled) =>
      pluginHost().run(
        loginAdapterID,
        'website.open',
        () => website.setRememberLogin(enabled),
        websiteAdapters.resolve(loginAdapterID).entryURL,
      ),
    );
    handleWebsite('retryWebsiteLogin', none, () =>
      pluginHost().run(
        loginAdapterID,
        'website.open',
        () => website.retryLogin(),
        websiteAdapters.resolve(loginAdapterID).entryURL,
      ),
    );
    async function changePackage(
      action: 'install' | 'remove' | 'rollback',
      id?: string,
    ): Promise<PluginView[] | null> {
      if (packageAction) throw new Error('已有插件安装操作正在进行');
      const repo = getRepository(),
        workspace = repo.workspaceID,
        store = packageStore;
      if (!store) throw new Error('插件包目录不可用，请检查资料库警告');
      packageAction = true;
      const current = () => {
        if (
          repo !== getRepository() ||
          workspace !== repo.workspaceID ||
          store !== packageStore ||
          isUnavailable()
        )
          throw new Error('资料库或插件会话已变化，请重试');
      };
      try {
        let candidate: Awaited<ReturnType<PluginPackageStore['inspect']>> | undefined;
        const installed = id ? externalPackages.get(id) : undefined;
        if (action === 'install') {
          const file = await dialog.showOpenDialog(mainWindow, {
            title: '安装或更新第三方插件',
            properties: ['openFile'],
            filters: [{ name: 'Teachshell 插件', extensions: ['teachshell-plugin'] }],
          });
          current();
          if (file.canceled || !file.filePaths[0]) return null;
          candidate = await store.inspect(file.filePaths[0]);
          current();
        } else if (!installed && !(action === 'remove' && id && quarantinedPackages.has(id)))
          throw new Error('不能卸载或回滚内置插件');
        const pkg = candidate ??
          installed ?? {
            manifest: { id: id!, name: id!, version: '未知', permissions: [], allowedHosts: [] },
            publisher: { name: '校验失败，无法确认' },
            fingerprint: '保留原发布者密钥记录',
          };
        const old = externalPackages.get(pkg.manifest.id);
        const label =
          action === 'remove'
            ? '卸载插件'
            : action === 'rollback'
              ? '回滚插件'
              : old
                ? '更新插件'
                : '安装插件';
        if (action === 'rollback' && !installed?.rollbackVersion)
          throw new Error('没有可回滚的版本');
        const decision = await dialog.showMessageBox(mainWindow, {
          type: 'warning',
          title: label,
          message: `${label}：${pkg.manifest.name}`,
          detail: `插件 ID：${pkg.manifest.id}\n版本：${old?.manifest.version ?? '未安装'} → ${action === 'remove' ? '卸载' : action === 'rollback' ? installed!.rollbackVersion : pkg.manifest.version}\n发布者：${pkg.publisher.name}\n公钥指纹：${pkg.fingerprint}\n声明权限：${pkg.manifest.permissions.join('、') || '无'}\n网站：${pkg.manifest.allowedHosts.join('、') || '无'}\n\n签名仅证明包完整及发布密钥一致，不代表发布者已受审核。第三方代码在独立沙箱中运行。新安装默认停用；更新不增加授权。卸载保留已有课程、资料和私有设置。`,
          buttons: ['取消', label],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        current();
        if (decision.response !== 1) return null;
        setSwitching(true);
        let completePackageCommit!: () => void;
        packageCommit = new Promise<void>((resolve) => {
          completePackageCommit = resolve;
        });
        try {
          // Removing executable code also revokes retained policy so reinstall requires fresh grants.
          if (action === 'remove') await pluginHost().revokeRetainedPolicy(id!);
          if (action === 'install' && !externalPackages.has(candidate!.manifest.id))
            await pluginHost().revokeRetainedPolicy(candidate!.manifest.id);
          await closeWebsite();
          await websiteAction?.catch(() => {});
          if (isQuitting()) throw new Error('应用正在退出，插件包未修改');
          if (action === 'install') await store.install(candidate!);
          else if (action === 'remove') await store.remove(id!, installed?.digest);
          else await store.rollback(id!, installed!.digest, installed!.rollbackVersion);
        } finally {
          try {
            if (!isQuitting()) await setupWebsite();
          } finally {
            setSwitching(false);
            post('plugins-changed', null);
            completePackageCommit();
            packageCommit = undefined;
          }
        }
        return pluginViews();
      } finally {
        packageAction = false;
      }
    }
    handle('installPlugin', none, () => changePackage('install'));
    handle('uninstallPlugin', z.tuple([z.string().min(1).max(80)]), (id) =>
      changePackage('remove', id),
    );
    handle('rollbackPlugin', z.tuple([z.string().min(1).max(80)]), (id) =>
      changePackage('rollback', id),
    );
    handle('listPlugins', none, () => pluginViews());
    const pluginID = z.string().min(1).max(80);
    const pluginPolicy = z
      .object({
        enabled: z.boolean(),
        permissions: z.array(z.enum(pluginPermissions)).max(pluginPermissions.length),
        hosts: z.array(z.string().min(1).max(253)).max(64),
      })
      .strict();
    handle('setPluginPolicy', z.tuple([pluginID, pluginPolicy]), async (id, policy) => {
      await pluginHost().setPolicy(id, policy);
      return pluginViews();
    });
    handle('retryPlugin', z.tuple([pluginID]), async (id) => {
      await pluginHost().retry(id);
      return pluginViews();
    });
    handle('listWebsiteAdapters', none, () =>
      websiteAdapters.list(loginAdapterID).map((adapter) => {
        const host = plugins;
        const can = (permission: 'website.open' | 'timetable.read' | 'timetable.import') => {
          try {
            if (!host) return false;
            host.check(adapter.id, permission, adapter.entryURL);
            return true;
          } catch {
            return false;
          }
        };
        let issue: string | undefined;
        try {
          if (!host) throw new Error('插件授权未能安全加载，插件已暂停');
          host.check(adapter.id, 'website.open', adapter.entryURL);
        } catch (error) {
          issue = String(error);
        }
        return {
          ...adapter,
          sessionRevision: websiteSessionRevision,
          canOpen: can('website.open'),
          canReadTimetable: can('website.open') && can('timetable.read'),
          canImportTimetable: can('timetable.import'),
          issue,
          canRememberLogin: adapter.canRememberLogin && can('website.open'),
        };
      }),
    );
    const websiteSelector = z.string().min(1).max(80);
    handleWebsite(
      'openWebsite',
      z.tuple([z.string().url().max(3000), websiteSelector]),
      (url, adapterID) =>
        pluginHost().run(
          websiteAdapters.resolve(adapterID).id,
          'website.open',
          () => website.open(url, adapterID),
          url,
        ),
    );
    handleWebsite('inspectWebsite', z.tuple([websiteSelector]), async (adapterID) => {
      const repo = getRepository(),
        workspaceID = repo.workspaceID,
        host = pluginHost();
      const adapter = websiteAdapters.resolve(adapterID);
      if (adapter.kind !== 'timetable') throw new Error('教学平台仅支持浏览，不提供课程或资料导入');
      return host.run(adapter.id, 'timetable.read', async (lease) => {
        const result = await website.inspect(adapter.id);
        if (repo !== getRepository() || workspaceID !== repo.workspaceID)
          throw new Error('资料库已切换，请重新读取');
        await repo.sync();
        host.assertLease(lease, 'timetable.read', result.url);
        if (host !== plugins) throw new Error('插件会话已失效');
        const proposalID = randomUUID();
        for (const [key, value] of proposals)
          if (Date.now() - value.created > 15 * 60000) proposals.delete(key);
        while (proposals.size >= 100) proposals.delete(proposals.keys().next().value!);
        proposals.set(proposalID, {
          result,
          root: repo.root,
          workspaceID,
          revision: repo.snapshot().revision,
          created: Date.now(),
          host,
          lease,
        });
        return { ...result, proposalID };
      });
    });
  }
  return {
    setup: setupWebsite,
    close: closeWebsite,
    registerIPC,
    importProposal,
    clearProposals: () => proposals.clear(),
    waitForWebsite: () => websiteAction?.catch(() => {}),
    waitForPackage: () => packageCommit,
  };
}
