import { validateAppearancePatch } from '../../shared/appearance.ts';
import { observeScrollContact } from './scroll-contact.ts';
import type { Appearance, AppearancePatch } from '../../shared/appearance.ts';
import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  Menu,
  shell,
  protocol,
  net,
  nativeTheme,
  safeStorage,
  nativeImage,
  session,
  clipboard,
  ClipboardItem,
  Notification,
} from 'electron';
import fs from 'node:fs/promises';
import { mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { watchLibrary } from '../services/filesystem/watch.ts';
import { z } from 'zod';
import { Repository, copyLibrary } from '../services/storage/repository.ts';
import { KeychainLoginStore } from '../services/website/login-storage.ts';
import { SettingsService } from '../services/storage/settings.ts';
import { portableDirectory, storePortablePath } from '../services/storage/portable.ts';
import {
  productName,
  applicationID,
  encryptionApplicationName,
  applicationDataDirectory,
} from '../services/storage/application-identity.ts';
import { DataUpgradeService, startupLibraryPath } from '../services/update/data-upgrade.ts';
import { ReleaseService } from '../services/update/releases.ts';
import { WebsiteBrowser } from '../services/website/browser.ts';
import {
  websiteAdapters as builtinWebsiteAdapters,
  loginAdapterID,
} from '../services/website/adapters/index.ts';
import { PluginHost } from '../services/plugins/host.ts';
import type { PluginLease } from '../services/plugins/host.ts';
import { builtinPlugins } from '../services/plugins/builtins.ts';
import { PluginPackageStore } from '../services/plugins/packages.ts';
import type { InstalledPluginPackage } from '../services/plugins/packages.ts';
import { ExternalPluginRuntime } from '../services/plugins/external-runtime.ts';
import { WebsiteAdapterRegistry } from '../services/website/adapters/registry.ts';
import type { PluginView } from '../../shared/plugins.ts';
import { ChatService } from '../services/ai/chat.ts';
import { AIConnectionTest } from '../services/ai/connection.ts';
import { MCPServer } from '../services/mcp/server.ts';
import type { ToolProvider } from '../services/mcp/tools.ts';
import { createRepositoryTools } from '../services/mcp/repository-tools.ts';
import {
  courseInput,
  coursePatch,
  materialPatch,
  folderInput,
  folderPatch,
  importInput,
  taskInput,
  settingsInput,
  aiConnectionInput,
  schemas,
  trustedSender,
} from './validation.ts';
import { digest } from '../services/storage/atomic.ts';
import { safePath, folderDirectory } from '../services/filesystem/paths.ts';
import type { Settings, WebsiteResult } from '../../shared/api.ts';
import { exportMaterialZip } from '../services/resource/zip-export.ts';
import { copyWindowsFiles, fileClipboardFormats } from '../services/resource/clipboard-files.ts';
import { exportMaterials } from '../services/resource/export.ts';
import { MaterialThumbnails } from '../services/resource/thumbnails.ts';
import { HomeworkService } from '../services/resource/homework.ts';
import { canOpenDocument } from '../services/resource/openable.ts';
import { installMaterialVersionIPC } from './material-version-ipc.ts';
import { swiftNow } from '../../shared/model.ts';
import { readReminderSettings, validateReminderRule } from '../../shared/reminders.ts';
import type { ReminderRule, ScheduledReminder } from '../../shared/reminders.ts';
import {
  ReminderRuntime,
  evaluateReminderPython,
  reminderPythonContext,
} from '../services/reminders.ts';
const scheduleLaunchedAt = Date.now();
let websiteAction: Promise<unknown> | undefined;
const websiteActions = new Set([
  'openWebsite',
  'inspectWebsite',
  'rememberWebsiteLogin',
  'retryWebsiteLogin',
]);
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
let clearMaterialVersions: (() => void) | undefined;
const testRoot = process.env.TEACHSHELF_TEST_ROOT;
app.setName(encryptionApplicationName);
app.setAboutPanelOptions({ applicationName: productName });
if (process.platform === 'win32') app.setAppUserModelId(applicationID);
let portableRoot: string | undefined;
try {
  const directory = portableDirectory(process.platform, app.isPackaged, process.env);
  if (directory) {
    portableRoot = realpathSync(directory);
    const data = applicationDataDirectory(portableRoot, true);
    mkdirSync(data, { recursive: true });
    app.setPath('userData', data);
    app.setPath('sessionData', data);
    mkdirSync(path.join(data, 'Crashpad'), { recursive: true });
    mkdirSync(path.join(data, 'logs'), { recursive: true });
    app.setPath('crashDumps', path.join(data, 'Crashpad'));
    app.setAppLogsPath(path.join(data, 'logs'));
  }
} catch (error) {
  dialog.showErrorBox(
    '无法打开便携版数据',
    '请将便携 EXE 与 TeachshellData 一起放在可写文件夹中，然后重试。\n' + String(error),
  );
  app.exit(1);
}
// Use Teachshell for fresh installations and reuse the legacy profile in place.
if (!portableRoot)
  app.setPath(
    'userData',
    testRoot ? path.join(testRoot, 'app-data') : applicationDataDirectory(app.getPath('appData')),
  );
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'shelf-preview',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);
let mainWindow: BrowserWindow;
let repository: Repository;
let reminderRuntime: ReminderRuntime;
let reminderTimer: ReturnType<typeof setInterval> | undefined;
const reminderTests = new Map<AbortController, Promise<unknown>>();
async function cancelReminderTests() {
  for (const controller of reminderTests.keys()) controller.abort();
  await Promise.allSettled([...reminderTests.values()]);
}
const activeNotifications = new Set<Notification>();
async function deliverReminder(value: ScheduledReminder) {
  if (!Notification.isSupported()) throw new Error('当前系统不支持桌面通知');
  if (testRoot) return;
  const notification = new Notification({
    title: value.title,
    body: value.body,
    silent: !value.sound,
  });
  activeNotifications.add(notification);
  notification.on('close', () => activeNotifications.delete(notification));
  notification.on('failed', () => activeNotifications.delete(notification));
  notification.on('click', () => {
    mainWindow?.show();
    mainWindow?.focus();
    post('menu', 'reminders');
  });
  notification.show();
}
async function authorizeReminderScript(rule: ReminderRule) {
  const active = repository;
  if (rule.kind !== 'python' || (await reminderRuntime.trusted(rule))) return;
  const result = await dialog.showMessageBox(mainWindow, {
    type: 'question',
    title: '允许运行提醒脚本？',
    message: `允许运行「${rule.name}」的 Python 条件？`,
    detail: `解释器：${rule.pythonExecutable}\n该脚本以当前用户权限运行，可访问文件与网络。每次最多运行 10 秒。仅在你确认此版本源码后，应用才会执行它。`,
    buttons: ['取消', '允许运行'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (result.response !== 1) throw new Error('尚未允许运行此脚本');
  if (active !== repository || switching || quitting)
    throw new Error('资料库已切换或正在关闭，请重试');
  await reminderRuntime.trust(rule);
}
let settings: SettingsService;
const aiConnectionTest = new AIConnectionTest();
let dataUpgrades: DataUpgradeService;
const releases = new ReleaseService({
  version: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  portable: !!portableRoot,
});
let updateDownload: Promise<unknown> | undefined;
let website: WebsiteBrowser;
let plugins: PluginHost | undefined;
let websiteAdapters = builtinWebsiteAdapters;
let packageStore: PluginPackageStore | undefined;
let externalPackages = new Map<string, InstalledPluginPackage>();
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
let chat: ChatService;
let server: MCPServer;
let toolProvider: ToolProvider;
let watcher: ReturnType<typeof watchLibrary> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let quitting = false;
let quitReadyToExit = false;
let switching = false;
let settingsChanges: Promise<unknown> = Promise.resolve();
let rendererURL = '';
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
const previews = new Map<string, { id: string; root: string; mime: string }>();
const mimeTypes: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.txt': 'text/plain',
  '.md': 'text/plain',
  '.csv': 'text/plain',
};
async function validatePreviewFile(file: string, mime: string) {
  if (mime !== 'application/pdf') return;
  const handle = await fs.open(file, 'r');
  try {
    const signature = Buffer.alloc(5);
    const { bytesRead } = await handle.read(signature, 0, signature.length, 0);
    if (bytesRead !== 5 || signature.toString('ascii') !== '%PDF-')
      throw new Error('文件内容不是有效的 PDF，无法预览');
  } finally {
    await handle.close();
  }
}
const post = (name: string, value: unknown) => {
  if (mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send('teachshelf:' + name, value);
};
async function setupWebsite() {
  websiteSessionRevision++;
  const repo = repository;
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
      reservedIDs: [...builtinPlugins.map((p) => p.manifest.id), 'teaching', 'timetable'],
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
          activate: (context: import('../../plugin-sdk/index.ts').PluginContext) =>
            runtimes.get(p.manifest.id)!.activate(context),
          deactivate: () => runtimes.get(p.manifest.id)!.deactivate(),
        })),
      ],
      onInvalidate: async (id) => {
        websiteSessionRevision++;
        for (const [key, proposal] of proposals)
          if (proposal.host === host && proposal.result.adapterID === id) proposals.delete(key);
        if (registry.all().some((adapter) => adapter.id === id))
          await instance?.deactivateAdapter(id);
      },
      onChanged: () => {
        if (host && plugins === host) post('plugins-changed', null);
      },
    });
  } catch (error) {
    repo.warnings.push('插件授权未能安全加载，插件已暂停：' + String(error));
  }
  plugins = host;
  instance = new WebsiteBrowser(
    path.join(__dirname, 'website-scripts'),
    digest(storePortablePath(repo.root, portableRoot)).slice(0, 16),
    {
      onLoginState: (status) => {
        if (website === instance && !quitting) {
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
          repository !== repo ||
          repo.workspaceID !== hostWorkspace ||
          (!initializing && (switching || quitting))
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
          (html: string, url: string) => runtimes.get(p.manifest.id)!.parseTimetable({ html, url }),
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
async function startMCP(config: Settings['mcp'] = settings.view().mcp) {
  await server?.stop();
  if (config.enabled) {
    server = new MCPServer({ port: config.port, token: config.token!, tools: toolProvider });
    await server.start();
  }
}
function settingsView(): Settings {
  const value = settings.view();
  return {
    ...value,
    mcp: { ...value.mcp, running: value.mcp.enabled && server?.port === value.mcp.port },
    theme: repository.snapshot().state.appearance,
  };
}
function setupChat() {
  chat?.cancel();
  const active = repository;
  toolProvider = createRepositoryTools(() => active);
  const instance = new ChatService({
    root: active.root,
    config: () => settings.ai(),
    tools: toolProvider,
    onEvent: (event) => {
      if (repository === active && chat === instance) post('chat', event);
    },
  });
  chat = instance;
}
async function watch() {
  await watcher?.close();
  if (timer) clearTimeout(timer);
  const repo = repository;
  watcher = watchLibrary(repo.root);
  const reconcile = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      if (repo !== repository || switching || quitting) return;
      repo.sync().catch((error) => {
        if (repo !== repository) return;
        repo.warnings = [String(error)];
        post('changed', repo.snapshot());
      });
    }, 500);
  };
  watcher.on('all', reconcile);
  // Reconcile once after registration: edits between Repository.open() and ready
  // must not depend on a later user action or a particular OS event filename.
  watcher.once('ready', reconcile);
  watcher.on('error', (error) => {
    if (repo !== repository) return;
    repo.warnings = [String(error)];
    post('changed', repo.snapshot());
  });
}
async function switchLibrary(root: string) {
  const resolved = await fs.realpath(root);
  // Two directory dialogs may resolve together. Acquire ownership after the
  // asynchronous path check, before opening or closing either repository.
  if (switching || quitting) throw new Error('资料库正在切换或关闭，请稍候');
  if (resolved === repository.root) return repository.snapshot();
  switching = true;
  aiConnectionTest.cancel();
  const previous = repository;
  const nextUpgrades = new DataUpgradeService(
    app.getPath('userData'),
    app.getVersion(),
    portableRoot,
  );
  let next: Repository | undefined;
  let saved = false;
  let paused = false;
  let websitesClosed = false;
  try {
    await Promise.allSettled([cancelReminderTests(), reminderRuntime?.cancelScripts()]);
    websitesClosed = true;
    await closeWebsite();
    await websiteAction?.catch(() => {});
    await settingsChanges;
    await nextUpgrades.preflight(root);
    next = await Repository.open(root, {
      beforeLoad: (root, existing) => nextUpgrades.prepare(root, existing),
    });
    await nextUpgrades.complete();
    await settings.setLibraryPath(next.root);
    saved = true;
    paused = true;
    await chat?.close();
    await server?.stop();
    await watcher?.close();
    if (timer) clearTimeout(timer);
    await previous.close();
    repository = next;
    dataUpgrades = nextUpgrades;
    if (process.platform === 'darwin') mainWindow?.closeFilePreview();
    previews.clear();
    proposals.clear();
    clearMaterialVersions?.();
    // A login-storage failure must not leave the renderer pointing at the old
    // library after the new repository has already been committed.
    try {
      await setupWebsite();
    } catch (error) {
      repository.warnings.push('教学网站会话暂不可用：' + String(error));
    }
    repository.onChanged = (snapshot) => {
      nativeTheme.themeSource = snapshot.state.appearance as Appearance;
      post('changed', snapshot);
    };
    nativeTheme.themeSource = repository.snapshot().state.appearance as Appearance;
    setupChat();
    try {
      await watch();
      await startMCP();
    } catch (e) {
      repository.warnings.push('资料库已打开，但后台服务启动失败：' + String(e));
    }
    post('changed', repository.snapshot());
    return repository.snapshot();
  } catch (error) {
    if (repository === previous) {
      await next?.close();
      if (saved) await settings.setLibraryPath(previous.root);
      if (websitesClosed) {
        try {
          await setupWebsite();
        } catch (recoveryError) {
          previous.warnings.push('插件会话恢复失败：' + String(recoveryError));
        }
      }
      if (paused) {
        setupChat();
        await watch();
        await startMCP();
      }
    }
    throw error;
  } finally {
    switching = false;
    post('plugins-changed', null);
  }
}
async function chooseDirectory(title: string) {
  const result = await dialog.showOpenDialog(mainWindow, {
    title,
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
}
function installIPC() {
  const handle = (name: string, args: z.ZodType, fn: (...args: any[]) => unknown) =>
    ipcMain.handle('teachshelf:' + name, async (event, ...input) => {
      if (
        !trustedSender(
          event.sender.id,
          event.senderFrame?.url,
          event.senderFrame === event.sender.mainFrame,
          mainWindow.webContents.id,
          rendererURL,
        )
      )
        throw new Error('拒绝不可信页面调用');
      if (switching || quitting) throw new Error('资料库正在切换或关闭，请稍候');
      const parsed = args.parse(input) as unknown[];
      const context = repository,
        workspace = context.workspaceID,
        changesWorkspace = ['openLibrary', 'importLibrary', 'restoreLibrary'].includes(name);
      const invoke = async () =>
        websiteActions.has(name) ? runWebsiteAction(() => fn(...parsed)) : fn(...parsed);
      const result = changesWorkspace ? await invoke() : await context.withRequestWorkspace(invoke);
      if (!changesWorkspace && (context !== repository || workspace !== context.workspaceID))
        throw new Error('资料库已切换，请在当前资料库重新操作');
      return result;
    });
  clearMaterialVersions = installMaterialVersionIPC({ handle, repository: () => repository });
  const none = z.tuple([]);
  handle('websiteLoginStatus', none, () => website.loginStatus());
  handle('rememberWebsiteLogin', z.tuple([z.boolean()]), (enabled) =>
    pluginHost().run(
      loginAdapterID,
      'website.open',
      () => website.setRememberLogin(enabled),
      websiteAdapters.resolve(loginAdapterID).entryURL,
    ),
  );
  handle('retryWebsiteLogin', none, () =>
    pluginHost().run(
      loginAdapterID,
      'website.open',
      () => website.retryLogin(),
      websiteAdapters.resolve(loginAdapterID).entryURL,
    ),
  );
  const oneID = z.tuple([schemas.id]);
  const optionalID = schemas.id.nullish().transform((v) => v ?? undefined);

  const workspaceGuard = z
    .object({ root: z.string().min(1).max(32768), revision: z.string().regex(/^[a-f0-9]{64}$/) })
    .strict();
  const guarded = <T>(
    guard: { root: string; revision: string } | undefined,
    action: (repo: Repository) => Promise<T>,
    latestPreference = false,
  ) => {
    const active = repository;
    return active.withMutationGuard(
      () => {
        if (
          active !== repository ||
          (guard &&
            (active.root !== guard.root ||
              (!latestPreference && active.snapshot().revision !== guard.revision)))
        )
          throw new Error('资料库或日程已变化，请重新选择发生项');
      },
      () => action(active),
    );
  };
  handle('reminderStatus', none, () => reminderRuntime.status());
  handle('saveReminders', z.tuple([z.unknown(), workspaceGuard]), async (input, guard) => {
    const active = repository;
    const value = readReminderSettings(input);
    if (active.root !== guard.root || active.snapshot().revision !== guard.revision)
      throw new Error('资料库已变化，请重新打开规则');
    // Imported libraries do not confer permission to execute their embedded scripts.
    for (const rule of value.rules.filter(
      (rule) => value.enabled && rule.enabled && rule.kind === 'python',
    )) {
      await authorizeReminderScript(rule);
      if (active !== repository || active.root !== guard.root)
        throw new Error('资料库已切换，请重试');
    }
    return guarded(guard, (repo) => repo.saveReminders(value));
  });
  handle('testReminder', none, () =>
    deliverReminder({
      id: 'test-' + randomUUID(),
      ruleID: randomUUID(),
      fireAt: swiftNow(),
      title: 'Teachshell 提醒已就绪',
      body: '这是一条系统测试通知。',
      sound: true,
    }),
  );
  handle('testReminderPython', z.tuple([z.unknown(), workspaceGuard]), async (input, guard) => {
    const active = repository,
      rule = validateReminderRule(input);
    if (active.root !== guard.root || active.snapshot().revision !== guard.revision)
      throw new Error('资料库已变化，请重新打开规则');
    await authorizeReminderScript(rule);
    if (active !== repository || active.snapshot().revision !== guard.revision)
      throw new Error('资料库已变化，请重新打开规则');
    if (switching || quitting) throw new Error('资料库正在切换或关闭');
    const controller = new AbortController();
    const task = evaluateReminderPython(
      rule,
      reminderPythonContext(active.state, Date.now()),
      controller.signal,
    );
    reminderTests.set(controller, task);
    try {
      const result = await task;
      if (active !== repository || switching || quitting) throw new Error('资料库已切换或正在关闭');
      return result;
    } finally {
      reminderTests.delete(controller);
    }
  });
  handle('openNotificationSettings', none, () =>
    shell.openExternal(
      process.platform === 'darwin'
        ? 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'
        : process.platform === 'win32'
          ? 'ms-settings:notifications'
          : 'settings://notifications',
    ),
  );
  const thumbnails = new MaterialThumbnails(
    () => repository,
    async (file) => {
      if (!['darwin', 'win32'].includes(process.platform)) return null;
      const image = await nativeImage.createThumbnailFromPath(file, { width: 420, height: 560 });
      return image.isEmpty() ? null : image.toDataURL();
    },
  );
  handle('thumbnailMaterial', z.tuple([schemas.id, z.string().min(1).max(32768)]), (id, root) =>
    thumbnails.get(id, root),
  );
  handle('quickLookMaterial', z.tuple([schemas.id, workspaceGuard]), async (id, guard) => {
    if (process.platform !== 'darwin') return false;
    return guarded(guard, (repo) =>
      repo.withWorkspace(async () => {
        const file = await repo.resolveMaterial(id);
        if (!canOpenDocument(file)) throw new Error('该格式无法快速查看');
        if (repo !== repository) throw new Error('资料库已切换，请重试');
        if (switching || quitting) throw new Error('资料库正在切换或关闭');
        mainWindow.previewFile(file, repo.state.materials.find((m) => m.id === id)?.originalName);
        return true;
      }),
    );
  });
  const homework = new HomeworkService(() => repository);
  const homeworkPath = z.string().max(32768);
  handle('listHomework', z.tuple([optionalID, homeworkPath.optional()]), (cid, relative) =>
    homework.list(cid, relative),
  );
  handle(
    'createHomeworkFolder',
    z.tuple([optionalID, homeworkPath, z.string().min(1).max(255)]),
    (cid, relative, name) => homework.createFolder(cid, relative, name),
  );
  handle(
    'renameHomework',
    z.tuple([optionalID, homeworkPath, z.string().min(1).max(255)]),
    (cid, relative, name) => homework.rename(cid, relative, name),
  );
  handle(
    'importHomework',
    z.tuple([optionalID, homeworkPath.optional(), z.boolean().optional()]),
    async (cid, relative, directories) => {
      const repo = repository;
      const chosen = await dialog.showOpenDialog(mainWindow, {
        title: directories ? '复制文件夹到作业目录' : '复制文件到作业目录',
        properties: [directories ? 'openDirectory' : 'openFile', 'multiSelections'],
      });
      if (chosen.canceled) return { imported: 0, skipped: 0, errors: [] };
      if (repo !== repository) throw new Error('资料库已切换，请重试');
      return homework.importFiles(cid, relative ?? '', chosen.filePaths);
    },
  );
  handle(
    'importDroppedHomework',
    z.tuple([
      z.array(z.string().min(1).max(32768)).min(1).max(5000),
      optionalID,
      homeworkPath,
      workspaceGuard,
    ]),
    (files, cid, relative, guard) =>
      guarded(guard, () => homework.importFiles(cid, relative, files)),
  );
  handle(
    'copyHomeworkPaths',
    z.tuple([optionalID, z.array(homeworkPath).min(1).max(5000), workspaceGuard]),
    (cid, paths, guard) =>
      guarded(guard, () =>
        homework.withResolvedPaths(cid, paths, (files) => {
          clipboard.writeText(files.join('\n'));
          return files.length;
        }),
      ),
  );
  handle('openHomework', z.tuple([optionalID, homeworkPath]), async (cid, relative) => {
    const file = await homework.resolve(cid, relative);
    if (!(await fs.stat(file)).isDirectory() && !canOpenDocument(file))
      throw new Error('该文件类型请在文件管理器中打开');
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
  });
  handle('revealHomework', z.tuple([optionalID, homeworkPath]), async (cid, relative) => {
    const file = await homework.resolve(cid, relative);
    shell.showItemInFolder(file);
  });
  handle('mountHomework', z.tuple([schemas.id, z.boolean().optional()]), async (cid, reset) => {
    const repo = repository;
    if (reset) return repo.setHomeworkFolder(cid);
    const selected = await chooseDirectory('选择课程作业目录');
    if (!selected) return null;
    if (repo !== repository) throw new Error('资料库已切换，请重试');
    return repo.setHomeworkFolder(cid, selected);
  });
  handle('snapshot', none, () => repository.snapshot());
  handle('createCourse', z.tuple([courseInput]), (input) => repository.createCourse(input));
  handle('updateCourse', z.tuple([schemas.id, coursePatch]), (id, patch) =>
    repository.updateCourse(id, patch),
  );
  handle('deleteCourse', oneID, (id) => repository.deleteCourse(id));
  handle(
    'reorderCourse',
    z.tuple([schemas.id, optionalID, schemas.ids, workspaceGuard]),
    (id, beforeID, visibleIDs, guard) =>
      guarded(guard, (repo) => repo.reorderCourse(id, beforeID, visibleIDs)),
  );
  handle(
    'reorderMaterials',
    z.tuple([schemas.ids, optionalID, workspaceGuard]),
    (ids, beforeID, guard) => guarded(guard, (repo) => repo.reorderMaterials(ids, beforeID)),
  );
  handle('relinkMaterial', z.tuple([schemas.id, workspaceGuard]), async (id, guard) => {
    const active = repository;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '重新关联资料文件',
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    if (active !== repository) throw new Error('资料库已切换，请重试');
    return guarded(guard, (repo) => repo.relinkMaterial(id, result.filePaths[0]));
  });
  handle('revealLibrary', none, async () => {
    const error = await shell.openPath(repository.root);
    if (error) throw new Error(error);
  });
  handle('revealFolder', oneID, async (id) => {
    const repo = repository;
    await repo.withWorkspace(async (state) => {
      const folder = state.materialFolders.find((item) => item.id === id);
      if (!folder) throw new Error('文件夹不存在');
      const file = await safePath(repo.root, folderDirectory(state, folder));
      if (!(await fs.stat(file)).isDirectory()) throw new Error('文件夹不存在');
      shell.showItemInFolder(file);
    });
  });
  handle('exportMaterials', z.tuple([schemas.ids]), async (ids) => {
    const repo = repository;
    const selected = await chooseDirectory('选择导出资料副本的文件夹');
    if (!selected) return null;
    if (repo !== repository) throw new Error('资料库已切换，请重试');
    return exportMaterials(repo, ids, selected);
  });
  handle('importFiles', z.tuple([importInput]), async (input) => {
    const repo = repository;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '导入资料',
      properties:
        process.platform === 'darwin'
          ? ['openFile', 'openDirectory', 'multiSelections']
          : ['openFile', 'multiSelections'],
    });
    if (result.canceled) return { imported: 0, skipped: 0, errors: [] };
    if (repo !== repository) throw new Error('资料库已切换，请重试');
    return repo.importFiles(result.filePaths, input);
  });
  handle(
    'importDropped',
    z.tuple([z.array(z.string().min(1).max(32768)).max(5000), importInput]),
    (paths, input) => repository.importFiles(paths, input),
  );
  handle(
    'updateMaterial',
    z.tuple([schemas.id, materialPatch, materialPatch.optional()]),
    (id, patch, expected) =>
      repository.withMutationGuard(
        (state) => {
          const current = state.materials.find((m) => m.id === id);
          if (!current) throw new Error('资料不存在');
          for (const [key, value] of Object.entries(expected ?? {})) {
            const actual = key === 'filename' ? current.originalName : current[key];
            if (actual !== value) throw new Error('资料已被其他操作更新，请还原并重新编辑');
          }
        },
        () => repository.updateMaterial(id, patch),
      ),
  );
  handle(
    'moveMaterials',
    z.tuple([schemas.ids, optionalID, optionalID]),
    (ids, courseID, folderID) => repository.moveMaterials(ids, courseID, folderID),
  );
  handle('removeMaterials', z.tuple([schemas.ids]), (ids) => repository.removeMaterials(ids));
  handle('createFolder', z.tuple([folderInput]), (input) => repository.createFolder(input));
  handle('updateFolder', z.tuple([schemas.id, folderPatch]), (id, patch) =>
    repository.updateFolder(id, patch),
  );
  handle('dissolveFolder', oneID, (id) => repository.dissolveFolder(id));
  handle('openMaterial', oneID, async (id) => {
    const repo = repository;
    const file = await repo.resolveMaterial(id);
    if (repo !== repository) throw new Error('资料库已切换，请重试');
    if (!canOpenDocument(file))
      throw new Error('不从资料管理器执行程序或脚本，请使用“显示文件位置”');
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
    if (repo !== repository) throw new Error('资料库已切换，请重试');
    await repo.updateMaterial(id, { lastOpenedAt: swiftNow() });
  });
  handle('revealMaterial', oneID, async (id) =>
    shell.showItemInFolder(await repository.resolveMaterial(id)),
  );
  handle('previewMaterial', oneID, async (id) => {
    const repo = repository;
    const file = await repo.resolveMaterial(id);
    if (repo !== repository) throw new Error('资料库已切换，请重试');
    const mime = mimeTypes[path.extname(file).toLowerCase()];
    if (!mime) throw new Error('该格式请使用系统应用打开');
    await validatePreviewFile(file, mime);
    if (repo !== repository) throw new Error('资料库已切换，请重试');
    const token = randomUUID();
    if (previews.size > 100) previews.clear();
    previews.set(token, { id, root: repo.root, mime });
    return {
      url: 'shelf-preview://' + token + '/content',
      mime,
      name: repo.state.materials.find((m) => m.id === id)!.originalName,
    };
  });
  handle('sync', none, () => repository.sync());
  handle('importLibrary', none, async () => {
    const source = await chooseDirectory('选择原版资料库（含 library.json 的文件夹）');
    if (!source) return null;
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '选择副本资料库保存位置',
      defaultPath: path.join(app.getPath('documents'), '课屿跨平台资料库'),
    });
    if (result.canceled || !result.filePath) return null;
    await copyLibrary(source, result.filePath);
    return switchLibrary(result.filePath);
  });
  handle('openLibrary', none, async () => {
    const root = await chooseDirectory('打开跨平台资料库');
    return root ? switchLibrary(root) : null;
  });
  handle('restoreLibrary', z.tuple([workspaceGuard]), async (guard) => {
    const repo = repository,
      workspace = repo.workspaceID;
    const chosen = await dialog.showOpenDialog(mainWindow, {
      title: '选择要还原的备份资料库',
      properties: ['openDirectory', 'treatPackageAsDirectory'],
    });
    const source = chosen.filePaths[0];
    if (chosen.canceled || !source) return null;
    const decision = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '还原备份',
      message: '用此备份还原当前资料库？',
      detail: `备份：${source}\n当前资料库：${repo.root}\n当前索引、资料及聊天将保留在 History 中；外部引用文件保持原位。`,
      buttons: ['取消', '还原备份'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (decision.response !== 1) return null;
    if (repo !== repository || workspace !== repo.workspaceID || switching || quitting)
      throw new Error('资料库已切换，请重试');
    switching = true;
    aiConnectionTest.cancel();
    const onChanged = repo.onChanged;
    repo.onChanged = undefined;
    let failure: unknown;
    let restoreBlocked = false;
    let websitesClosed = false;
    try {
      websitesClosed = true;
      await closeWebsite();
      await websiteAction?.catch(() => {});
      await settingsChanges;
      await chat?.close();
      await server?.stop();
      await watcher?.close();
      if (timer) clearTimeout(timer);
      await guarded(guard, (active) => active.restoreBackup(source));
      if (process.platform === 'darwin') mainWindow.closeFilePreview();
      previews.clear();
      proposals.clear();
      clearMaterialVersions?.();
      thumbnails.clear();
      nativeTheme.themeSource = repo.state.appearance as Appearance;
    } catch (error) {
      failure = error;
      try {
        await fs.lstat(path.join(repo.root, '.desktop-restore.json'));
        restoreBlocked = true;
      } catch (checkError) {
        if ((checkError as NodeJS.ErrnoException).code !== 'ENOENT') restoreBlocked = true;
      }
      if (restoreBlocked)
        failure = new Error(
          '备份恢复未能安全完成，已保留原文件和恢复日志，并暂停资料库写入。请退出应用后重新打开以恢复事务。' +
            String(error),
        );
    } finally {
      repo.onChanged = onChanged;
      if (!restoreBlocked) {
        if (websitesClosed) {
          try {
            await setupWebsite();
          } catch (error) {
            repo.warnings.push('插件会话恢复失败：' + String(error));
          }
        }
        setupChat();
        try {
          await watch();
          await startMCP();
        } catch (error) {
          repo.warnings.push('后台服务启动失败：' + String(error));
        }
        switching = false;
        post('plugins-changed', null);
        post('changed', repo.snapshot());
      }
    }
    if (failure) throw failure;
    return repo.snapshot();
  });
  handle('backupLibrary', none, async () => {
    const repo = repository;
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '备份完整资料库',
      defaultPath: path.join(
        app.getPath('documents'),
        '课屿备份-' + new Date().toISOString().slice(0, 10),
      ),
    });
    if (repo !== repository) throw new Error('资料库已切换，请重试');
    return result.canceled || !result.filePath ? null : repo.backup(result.filePath);
  });

  handle('importTimetable', z.tuple([z.string().uuid().optional()]), async (proposalID) => {
    const repo = repository;
    if (proposalID) {
      const proposal = proposals.get(proposalID);
      if (!proposal || !proposal.result.adapterID) throw new Error('课表预览已过期');
      const host = pluginHost();
      const guard = () => {
        if (
          plugins !== host ||
          proposal.host !== host ||
          repository !== repo ||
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
    // User-selected offline JSON imports remain a core feature, independent of plugins.
    const chosen = await dialog.showOpenDialog(mainWindow, {
      title: '导入本科课表 JSON',
      properties: ['openFile'],
      filters: [{ name: '课表 JSON', extensions: ['json'] }],
    });
    if (chosen.canceled) return null;
    const p = chosen.filePaths[0];
    if ((await fs.stat(p)).size > 2 * 1024 * 1024) throw new Error('课表JSON过大');
    const data = JSON.parse(await fs.readFile(p, 'utf8'));
    if (repo !== repository) throw new Error('资料库已切换，请重试');
    return repo.importTimetable(data);
  });
  const scheduleDate = z.union([z.number().finite(), z.string().datetime({ offset: true })]);
  handle(
    'saveTimetableSettings',
    z.tuple([
      schemas.id,
      z
        .object({
          name: z.string().min(1).max(500).optional(),
          weekOneMonday: scheduleDate.nullish(),
          weekCount: z.number().int().min(1).max(60).optional(),
          endDate: scheduleDate.nullish(),
          sectionTimes: z
            .array(
              z
                .object({
                  section: z.number().int().min(1).max(30),
                  startMinute: z.number().int().min(0).max(1439),
                  endMinute: z.number().int().min(1).max(1440),
                })
                .strict(),
            )
            .max(30)
            .optional(),
        })
        .strict(),
      workspaceGuard.optional(),
    ]),
    (id, input, guard) => guarded(guard, (repo) => repo.saveTimetableSettings(id, input)),
  );
  let exportingZip = false;
  handle('copyMaterialFiles', z.tuple([schemas.ids, workspaceGuard]), async (ids, guard) => {
    const active = repository;
    const files = await guarded(guard, (repo) =>
      repo.withWorkspace(async () =>
        Promise.all(ids.map((id: string) => repo.resolveMaterial(id))),
      ),
    );
    if (active !== repository) throw new Error('资料库已切换，请重试');
    if (process.platform === 'win32') await copyWindowsFiles(files);
    else
      await clipboard.write(
        fileClipboardFormats(files, process.platform).map(
          (formats) =>
            new ClipboardItem(
              Object.fromEntries(
                Object.entries(formats).map(([format, value]) => [format, new Blob([value])]),
              ),
            ),
        ),
      );
    return files.length;
  });
  handle('exportMaterialZip', z.tuple([schemas.ids, workspaceGuard]), async (ids, guard) => {
    if (exportingZip) throw new Error('ZIP 导出正在进行，请稍候');
    const active = repository;
    if (active.root !== guard.root || active.snapshot().revision !== guard.revision)
      throw new Error('资料库已变化，请重新选择资料');
    exportingZip = true;
    try {
      const target = await dialog.showSaveDialog(mainWindow, {
        title: '导出为 ZIP',
        defaultPath: '课程资料.zip',
        filters: [{ name: 'ZIP 压缩文件', extensions: ['zip'] }],
        message: '保留课程及文件夹分组；请选择新的文件名，已有 ZIP 不会被覆盖。',
      });
      if (target.canceled || !target.filePath) return null;
      if (active !== repository) throw new Error('资料库已切换，请重试');
      return await guarded(guard, (repo) => exportMaterialZip(repo, ids, target.filePath!));
    } finally {
      exportingZip = false;
    }
  });
  handle(
    'copyWeekImage',
    z.tuple([
      z
        .object({
          x: z.number().int().min(0),
          y: z.number().int().min(0),
          width: z.number().int().min(1).max(10000),
          height: z.number().int().min(1).max(10000),
        })
        .strict(),
    ]),
    async (rect) => {
      const [width, height] = mainWindow.getContentSize();
      if (rect.x + rect.width > width || rect.y + rect.height > height)
        throw new Error('课表超出可见窗口，请调整窗口后重试');
      const image = await mainWindow.webContents.capturePage(rect);
      if (image.isEmpty()) throw new Error('无法拍摄当前周课表');
      await clipboard.write([
        new ClipboardItem({
          'image/png': new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' }),
        }),
      ]);
      return image.getSize();
    },
  );
  handle('scheduleLaunchedAt', z.tuple([]), () => scheduleLaunchedAt);
  handle('chooseCursorAvatar', z.tuple([workspaceGuard]), async (guard) => {
    const active = repository;
    const chosen = await dialog.showOpenDialog(mainWindow, {
      title: '选择游标头像',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (chosen.canceled || !chosen.filePaths[0]) return null;
    if (
      repository !== active ||
      active.root !== guard.root ||
      active.snapshot().revision !== guard.revision
    )
      throw new Error('资料库已变化，请重新打开设置');
    const file = chosen.filePaths[0];
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw new Error('请选择 20 MB 以内的图片');
    const image = nativeImage.createFromBuffer(await fs.readFile(file));
    if (image.isEmpty()) throw new Error('无法读取这张图片');
    const size = image.getSize();
    const png = image
      .resize(
        size.width >= size.height
          ? { width: Math.min(128, size.width) }
          : { height: Math.min(128, size.height) },
      )
      .toPNG();
    if (png.length > 128 * 1024) throw new Error('头像太大，请选择更小的图片');
    return png.toString('base64');
  });
  handle('saveQuickPlanCreation', z.tuple([z.boolean(), workspaceGuard]), (enabled, guard) =>
    guarded(guard, (repo) => repo.saveQuickPlanCreation(enabled), true),
  );
  handle(
    'createQuickPlan',
    z.tuple([
      z
        .object({
          day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          range: z
            .object({
              start: z.number().int().min(0).max(1439),
              end: z.number().int().min(1).max(1440),
            })
            .strict(),
          title: z.string().min(1).max(500),
          location: z.string().max(10000),
          colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
          courseID: schemas.id.optional(),
        })
        .strict(),
      workspaceGuard,
    ]),
    (input, guard) => guarded(guard, (repo) => repo.createQuickPlan(input)),
  );
  handle(
    'saveAppearance',
    z.tuple([
      z.custom<AppearancePatch>((value) => {
        try {
          validateAppearancePatch(value);
          return true;
        } catch {
          return false;
        }
      }),
      workspaceGuard,
    ]),
    (input, guard) => {
      // Swift saves immediate preferences with last-choice-wins semantics.
      // Keep the root guard and durable queue, allowing unrelated file sync or
      // consecutive control changes. A modal accent preview keeps its revision guard.
      const immediate =
        Object.keys(input).length === 1 &&
        input.accentColor === undefined &&
        input.scheduleCursor === undefined;
      return guarded(
        guard,
        (repo) => repo.saveAppearance(input, immediate ? undefined : guard.revision),
        immediate,
      );
    },
  );
  handle(
    'saveToolbarSettings',
    z.tuple([z.array(z.string().max(30)).max(6), workspaceGuard]),
    (actions, guard) => guarded(guard, (repo) => repo.saveToolbarSettings(actions, guard.revision)),
  );
  handle(
    'cancelTimetableClass',
    z.tuple([
      schemas.id,
      schemas.id,
      scheduleDate,
      z.string().max(2000).optional(),
      workspaceGuard.optional(),
    ]),
    (id, mid, date, reason, guard) =>
      guarded(guard, (repo) => repo.cancelTimetableClass(id, mid, date, reason)),
  );
  handle('restoreTimetableClass', z.tuple([schemas.id, schemas.id]), (id, cid) =>
    repository.restoreTimetableClass(id, cid),
  );
  handle(
    'rescheduleTimetableClass',
    z.tuple([
      schemas.id,
      schemas.id,
      scheduleDate,
      z
        .object({
          date: scheduleDate,
          startSection: z.number().int().min(1).max(30),
          sectionCount: z.number().int().min(1).max(30),
          classroom: z.string().max(10000),
          startMinute: z.number().int().min(0).max(1439).optional(),
          endMinute: z.number().int().min(1).max(1440).optional(),
        })
        .strict(),
      workspaceGuard.optional(),
    ]),
    (id, mid, date, input, guard) =>
      guarded(guard, (repo) => repo.rescheduleTimetableClass(id, mid, date, input)),
  );
  handle(
    'setTimetableMeetingMonthVisible',
    z.tuple([schemas.id, schemas.id, z.boolean(), workspaceGuard.optional()]),
    (id, mid, visible, guard) =>
      guarded(guard, (repo) => repo.setTimetableMeetingMonthVisible(id, mid, visible)),
  );
  handle(
    'restoreTimetableMove',
    z.tuple([schemas.id, schemas.id, workspaceGuard.optional()]),
    (id, rid, guard) => guarded(guard, (repo) => repo.restoreTimetableMove(id, rid)),
  );
  handle(
    'updateTimetableMeeting',
    z.tuple([
      schemas.id,
      schemas.id,
      z
        .object({
          weekday: z.number().int().min(1).max(7),
          startSection: z.number().int().min(1).max(30),
          sectionCount: z.number().int().min(1).max(30),
          classroom: z.string().max(10000),
          weeks: z.array(z.number().int().min(1).max(60)).min(1).max(60),
        })
        .strict(),
      workspaceGuard,
    ]),
    (id, mid, input, guard) =>
      guarded(guard, (repo) => repo.updateTimetableMeeting(id, mid, input)),
  );
  handle(
    'setTimetableMeetingColor',
    z.tuple([
      schemas.id,
      schemas.id,
      z
        .string()
        .regex(/^#[0-9a-f]{6}$/i)
        .nullable(),
      workspaceGuard,
    ]),
    (id, mid, hex, guard) => guarded(guard, (repo) => repo.setTimetableMeetingColor(id, mid, hex)),
  );
  handle(
    'deleteTimetableMeeting',
    z.tuple([schemas.id, schemas.id, workspaceGuard]),
    (id, mid, guard) => guarded(guard, (repo) => repo.deleteTimetableMeeting(id, mid)),
  );
  handle('undoTimetableChange', z.tuple([workspaceGuard]), (guard) =>
    guarded(guard, (repo) => repo.undoTimetableChange()),
  );
  handle('undoPlanChange', z.tuple([workspaceGuard]), (guard) =>
    guarded(guard, (repo) => repo.undoPlanChange()),
  );
  handle(
    'setPlanOccurrenceTime',
    z.tuple([
      schemas.id,
      scheduleDate,
      scheduleDate,
      z
        .object({
          start: z.number().int().min(0).max(1439),
          end: z.number().int().min(1).max(1440),
        })
        .strict()
        .refine((r) => r.start < r.end),
      workspaceGuard,
    ]),
    (id, original, day, range, guard) =>
      guarded(guard, (repo) => repo.setPlanOccurrenceTime(id, original, day, range)),
  );

  const planScope = z.enum(['all', 'thisOccurrence', 'thisAndFuture']);
  const advancedInput = taskInput
    .omit({ completedAt: true, archivedAt: true, cancelledAt: true })
    .extend({
      courseID: schemas.id.nullish(),
      endsAt: scheduleDate.nullish(),
      deadline: scheduleDate.nullish(),
      colorHex: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .nullish(),
      repeatRule: z
        .object({
          frequency: z.enum(['daily', 'weekly', 'monthly']),
          interval: z.number().int().min(1).max(366),
          until: scheduleDate.optional(),
        })
        .strict()
        .nullish(),
    })
    .strict();
  handle(
    'savePlan',
    z.tuple([
      advancedInput,
      planScope.optional(),
      scheduleDate.optional(),
      z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    ]),
    (input, scope, date, expectedRevision) =>
      repository.withMutationGuard(
        () => {
          if (expectedRevision && repository.snapshot().revision !== expectedRevision)
            throw new Error('编辑期间资料库已更新，请关闭编辑器后重新打开，避免覆盖其他修改');
        },
        () => repository.savePlan(input, scope, date),
      ),
  );
  handle(
    'setPlanStatus',
    z.tuple([
      schemas.id,
      z.enum([
        'complete',
        'reopen',
        'cancel',
        'restore',
        'archive',
        'unarchive',
        'resetOccurrence',
      ]),
      planScope.optional(),
      scheduleDate.optional(),
    ]),
    (id, action, scope, date) => repository.setPlanStatus(id, action, scope, date),
  );
  handle(
    'deletePlan',
    z.tuple([schemas.id, planScope.optional(), scheduleDate.optional()]),
    (id, scope, date) => repository.deletePlan(id, scope, date),
  );
  handle('saveTask', z.tuple([taskInput]), (task) => repository.saveTask(task));
  handle('deleteTasks', z.tuple([schemas.ids, workspaceGuard.optional()]), (ids, guard) =>
    guarded(guard, (repo) => repo.deleteTasks(ids)),
  );
  handle('deleteTimetableTerm', z.tuple([schemas.id, workspaceGuard]), (id, guard) =>
    guarded(guard, (repo) => repo.deleteTimetableTerm(id)),
  );
  handle('copyMCPConfiguration', z.tuple([z.enum(['http', 'stdio']).optional()]), (mode) => {
    const mcp = settings.view().mcp;
    const config =
      mode === 'stdio'
        ? {
            command: app.getPath('exe'),
            args: [
              path.join(app.isPackaged ? process.resourcesPath : __dirname, 'mcp-stdio.cjs'),
              '--config',
              path.join(app.getPath('userData'), 'desktop-settings.json'),
            ],
            env: { ELECTRON_RUN_AS_NODE: '1' },
          }
        : {
            url: `http://127.0.0.1:${mcp.port}/mcp`,
            headers: { Authorization: `Bearer ${mcp.token}` },
          };
    return clipboard.writeText(JSON.stringify({ mcpServers: { teachshelf: config } }, null, 2));
  });
  handle('appInfo', none, async () => {
    let release: { commit?: string; builtAt?: string } = {};
    try {
      release = JSON.parse(await fs.readFile(path.join(__dirname, 'release-info.json'), 'utf8'));
    } catch {}
    return {
      name: 'Teachshell',
      version: app.getVersion(),
      commit: release.commit ?? '',
      builtAt: release.builtAt ?? '',
      executable: app.getPath('exe'),
      packaged: app.isPackaged,
    };
  });
  handle('checkAppUpdate', none, () => releases.check());
  handle('dataUpgradeStatus', none, () => dataUpgrades.view());
  handle('revealUpgradeBackup', none, () => {
    const backup = dataUpgrades.view()?.backupPath;
    if (!backup) throw new Error('暂无升级备份');
    shell.showItemInFolder(path.join(backup, 'backup.json'));
  });
  handle('downloadAppUpdate', none, () => {
    if (updateDownload) throw new Error('正在准备升级备份，请稍候');
    const current = repository;
    const update = releases.download();
    updateDownload = (async () => {
      const answer = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        title: '备份并下载更新',
        message: `下载 Teachshell ${update.latestVersion} 安装包？`,
        detail:
          '先备份当前资料库、聊天及应用设置，再通过系统浏览器下载安装包。外部引用和挂载文件保留原位置，请另行备份。安装时正常退出 Teachshell；原生课屿不会被替换。',
        buttons: ['取消', '备份并下载'],
        defaultId: 1,
        cancelId: 0,
        noLink: true,
      });
      if (answer.response !== 1) return null;
      if (current !== repository || switching || quitting)
        throw new Error('资料库已切换或关闭，请重试');
      await settingsChanges;
      // The library queue prevents concurrent writes while the backup is copied.
      const backupPath = await current.withWorkspace(() =>
        dataUpgrades.backup(current.root, app.getVersion(), update.latestVersion),
      );
      if (current !== repository || switching || quitting)
        throw new Error('资料库已切换或关闭；备份已保留，请重新检查更新');
      await shell.openExternal(update.downloadURL!);
      return { backupPath, fileName: update.fileName! };
    })().finally(() => {
      updateDownload = undefined;
    });
    return updateDownload;
  });
  handle('settings', none, settingsView);
  handle('testAIConnection', z.tuple([aiConnectionInput]), (input) =>
    aiConnectionTest.test(settings.aiConnection(input)),
  );
  handle('cancelAIConnectionTest', none, () => aiConnectionTest.cancel());
  handle('unlockAIKey', none, async () => {
    await settings.unlockKey();
    return settingsView();
  });
  handle('saveSettings', z.tuple([settingsInput]), (input) => {
    const active = repository;
    const operation = settingsChanges.then(async () => {
      const previous = settings.view();
      const restart =
        input.mcpRotateToken === true ||
        (input.mcpEnabled !== undefined && input.mcpEnabled !== previous.mcp.enabled) ||
        (input.mcpPort !== undefined && input.mcpPort !== previous.mcp.port) ||
        ((input.mcpEnabled !== undefined || input.mcpPort !== undefined) &&
          previous.mcp.enabled &&
          server?.port !== previous.mcp.port);
      await settings.update(
        input,
        restart
          ? {
              apply: async (next) => {
                try {
                  await startMCP(next.mcp);
                } catch (error) {
                  throw new Error('MCP 启动失败，设置未保存：' + String(error));
                }
              },
              rollback: (old) => startMCP(old.mcp),
            }
          : undefined,
      );
      if (input.theme !== undefined)
        await active.saveAppearance({ appearance: input.theme as Appearance });
      return settingsView();
    });
    settingsChanges = operation.catch(() => {});
    return operation;
  });
  handle('chatHistory', none, () => chat.history());
  handle('sendChat', z.tuple([z.string().min(1).max(20000)]), (text) => chat.send(text));
  handle('cancelChat', none, () => chat.cancel());
  handle('confirmTool', z.tuple([z.string().uuid(), z.boolean()]), (id, approved) =>
    chat.confirm(id, approved),
  );
  handle('clearChat', none, () => chat.clear());
  async function changePackage(
    action: 'install' | 'remove' | 'rollback',
    id?: string,
  ): Promise<PluginView[] | null> {
    if (packageAction) throw new Error('已有插件安装操作正在进行');
    const repo = repository,
      workspace = repo.workspaceID,
      store = packageStore;
    if (!store) throw new Error('插件包目录不可用，请检查资料库警告');
    packageAction = true;
    const current = () => {
      if (
        repo !== repository ||
        workspace !== repo.workspaceID ||
        store !== packageStore ||
        switching ||
        quitting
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
      if (action === 'rollback' && !installed?.rollbackVersion) throw new Error('没有可回滚的版本');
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
      switching = true;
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
        if (quitting) throw new Error('应用正在退出，插件包未修改');
        if (action === 'install') await store.install(candidate!);
        else if (action === 'remove') await store.remove(id!, installed?.digest);
        else await store.rollback(id!, installed!.digest, installed!.rollbackVersion);
      } finally {
        try {
          if (!quitting) await setupWebsite();
        } finally {
          switching = false;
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
      permissions: z
        .array(z.enum(['website.open', 'timetable.read', 'timetable.import', 'storage']))
        .max(4),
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
  handle('openWebsite', z.tuple([z.string().url().max(3000), websiteSelector]), (url, adapterID) =>
    pluginHost().run(
      websiteAdapters.resolve(adapterID).id,
      'website.open',
      () => website.open(url, adapterID),
      url,
    ),
  );
  handle('inspectWebsite', z.tuple([websiteSelector]), async (adapterID) => {
    const repo = repository,
      workspaceID = repo.workspaceID,
      host = pluginHost();
    const adapter = websiteAdapters.resolve(adapterID);
    if (adapter.kind !== 'timetable') throw new Error('教学平台仅支持浏览，不提供课程或资料导入');
    return host.run(adapter.id, 'timetable.read', async (lease) => {
      const result = await website.inspect(adapter.id);
      if (repo !== repository || workspaceID !== repo.workspaceID)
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
function menu() {
  const action = (value: string) => () => post('menu', value);
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin'
      ? [
          {
            label: productName,
            submenu: [
              { role: 'about' as const, label: `关于 ${productName}` },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const, label: `隐藏 ${productName}` },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const, label: `退出 ${productName}` },
            ],
          },
        ]
      : []),
    {
      label: '文件',
      submenu: [
        { label: '新建课程', accelerator: 'CmdOrCtrl+N', click: action('create-course') },
        { label: '导入资料', accelerator: 'CmdOrCtrl+O', click: action('import') },
        { label: '复制导入资料库', click: action('import-library') },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: '视图',
      submenu: [
        { label: '全局搜索', accelerator: 'CmdOrCtrl+K', click: action('search') },
        { label: '后退', accelerator: 'CmdOrCtrl+[', click: action('back') },
        { label: '前进', accelerator: 'CmdOrCtrl+]', click: action('forward') },
        { type: 'separator' },
        { label: '全部资料', accelerator: 'CmdOrCtrl+1', click: action('all') },
        { label: '计划', accelerator: 'CmdOrCtrl+2', click: action('plans') },
        { label: 'AI 助手', accelerator: 'CmdOrCtrl+3', click: action('ai') },
        { label: '设置', accelerator: 'CmdOrCtrl+,', click: action('settings') },
        {
          id: 'sync-files',
          label: '同步文件',
          accelerator: 'CmdOrCtrl+R',
          click: action('sync'),
        },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
async function start() {
  settings = await new SettingsService(app.getPath('userData'), {
    crypto: safeStorage,
    platform: process.platform,
    portableRoot,
    secret:
      process.platform === 'darwin'
        ? (profile) =>
            new KeychainLoginStore(
              (testRoot && process.env.TEACHSHELF_TEST_KEYCHAIN_HELPER) ||
                path.join(
                  app.isPackaged ? process.resourcesPath : __dirname,
                  'teaching-session-keychain',
                ),
              profile,
              'ai-key',
            )
        : undefined,
  }).load();
  dataUpgrades = new DataUpgradeService(app.getPath('userData'), app.getVersion(), portableRoot);
  let selected: string | undefined;
  while (true) {
    try {
      const root =
        testRoot && !selected
          ? path.join(testRoot, 'library')
          : await startupLibraryPath(app.getPath('userData'), selected ?? settings.libraryPath);
      await dataUpgrades.preflight(root);
      repository = await Repository.open(root, {
        create: !selected && !settings.libraryPath,
        beforeLoad: (root, existing) => dataUpgrades.prepare(root, existing),
      });
      await dataUpgrades.complete();
      if (settings.libraryPath !== repository.root) await settings.setLibraryPath(repository.root);
      break;
    } catch (error) {
      await repository?.close();
      const result = await dialog.showMessageBox({
        type: 'error',
        title: '资料库需要检查',
        message: '暂时无法沿用资料库',
        detail: String(error),
        buttons: ['退出', '重试原位置', '选择已有 Desktop 资料库…'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (result.response === 0) {
        app.quit();
        return;
      }
      if (result.response === 2) {
        const choice = await dialog.showOpenDialog({
          title: '选择已有 Desktop 资料库',
          properties: ['openDirectory'],
        });
        if (!choice.canceled) selected = choice.filePaths[0];
      }
    }
  }
  reminderRuntime = new ReminderRuntime({
    repository: () => repository,
    directory: path.join(app.getPath('userData'), 'reminder-runtime'),
    supported: () => Notification.isSupported(),
    canRun: () => !switching && !quitting,
    deliver: deliverReminder,
  });
  reminderTimer = setInterval(() => {
    if (!switching && !quitting) void reminderRuntime.tick();
  }, 1000);
  reminderTimer.unref();
  repository.onChanged = (snapshot) => {
    nativeTheme.themeSource = snapshot.state.appearance as Appearance;
    post('changed', snapshot);
  };
  nativeTheme.themeSource = repository.snapshot().state.appearance as Appearance;
  if (settings.warning) repository.warnings.push(settings.warning);
  await setupWebsite();
  setupChat();
  protocol.handle('shelf-preview', async (request) => {
    try {
      const url = new URL(request.url);
      const item = previews.get(url.hostname);
      const repo = repository;
      if (!item || item.root !== repo.root || url.pathname !== '/content')
        return new Response('Not found', { status: 404 });
      const file = await repo.resolveMaterial(item.id);
      await validatePreviewFile(file, item.mime);
      const response = await net.fetch(pathToFileURL(file).href, { headers: request.headers });
      if (repo !== repository || previews.get(url.hostname) !== item) {
        await response.body?.cancel();
        return new Response('Not found', { status: 404 });
      }
      const headers = new Headers(response.headers);
      headers.set(
        'Content-Type',
        item.mime === 'text/plain' ? 'text/plain; charset=utf-8' : item.mime,
      );
      // Chromium's PDF viewer cannot load inside an HTML sandbox. It remains
      // isolated by Chromium, the preview origin and the main-process IPC gate.
      headers.set(
        'Content-Security-Policy',
        item.mime === 'application/pdf' ? "default-src 'none'" : "default-src 'none'; sandbox",
      );
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set(
        'Content-Disposition',
        "inline; filename*=UTF-8''" +
          encodeURIComponent(
            repo.state.materials.find((material) => material.id === item.id)?.originalName ??
              path.basename(file),
          ),
      );
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return new Response('File unavailable', { status: 404 });
    }
  });
  mainWindow = new BrowserWindow({
    width: 1260,
    height: 800,
    minWidth: 1020,
    minHeight: 680,
    title: 'Teachshell · 课屿',
    show: false,
    backgroundColor: '#f5f6f5',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      scrollBounce: process.platform === 'darwin',
    },
  });
  observeScrollContact(mainWindow, app.isPackaged, __dirname);
  mainWindow.webContents.session.setPermissionRequestHandler((_web, _permission, callback) =>
    callback(false),
  );
  mainWindow.webContents.session.setPermissionCheckHandler(() => false);
  mainWindow.webContents.on('input-event', (_event, input) => {
    if (input.type === 'gestureScrollBegin') post('scroll-phase', 'begin');
    else if (input.type === 'gestureScrollEnd' || input.type === 'gestureFlingStart')
      post('scroll-phase', 'end');
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault());
  mainWindow.webContents.on('will-attach-webview', (e) => e.preventDefault());
  mainWindow.webContents.on('will-prevent-unload', (event) => {
    const response = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      title: '未保存的修改',
      message: '当前编辑尚未保存。',
      detail: '返回编辑可以继续保存；放弃修改将关闭窗口。',
      buttons: ['返回编辑', '放弃修改并退出'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    // Electron allows the unload only when this event is prevented.
    if (response === 1) event.preventDefault();
  });
  mainWindow.on('closed', () => {
    void closeWebsite().catch(() => {});
  });
  rendererURL =
    !app.isPackaged && process.env.TEACHSHELF_DEV_URL === 'http://127.0.0.1:5173'
      ? 'http://127.0.0.1:5173/'
      : pathToFileURL(path.join(__dirname, '../dist/index.html')).href;
  installIPC();
  menu();
  await mainWindow.loadURL(rendererURL);
  mainWindow.show();
  await watch();
  try {
    await startMCP();
  } catch (e) {
    repository.warnings.push('MCP 启动失败：' + String(e));
    post('changed', repository.snapshot());
  }
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
  app
    .whenReady()
    .then(start)
    .catch((e) => {
      dialog.showErrorBox('Teachshell 启动失败', String(e));
      app.quit();
    });
}
app.on('window-all-closed', () => app.quit());
// A renderer may cancel beforeunload. Keep the library usable until all
// windows have actually agreed to close, then flush and release its lock.
app.on('will-quit', (event) => {
  if (quitReadyToExit) return;
  event.preventDefault();
  if (quitting) return;
  quitting = true;
  if (reminderTimer) clearInterval(reminderTimer);
  aiConnectionTest.cancel();
  if (timer) clearTimeout(timer);
  void (async () => {
    await Promise.allSettled([
      packageCommit,
      websiteAction,
      settingsChanges,
      chat?.close(),
      watcher?.close(),
      reminderRuntime?.stop(),
      cancelReminderTests(),
    ]);
    await Promise.allSettled([closeWebsite(), server?.stop()]);
    await repository?.close();
  })().finally(() => {
    quitReadyToExit = true;
    app.quit();
  });
});
