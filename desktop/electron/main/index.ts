import { app, BrowserWindow, dialog, Menu, nativeTheme, protocol, safeStorage } from 'electron';
import fs from 'node:fs/promises';
import { mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Appearance } from '../../shared/appearance.ts';
import type { Settings, WorkspaceGuard } from '../../shared/api.ts';
import { observeScrollContact } from './scroll-contact.ts';
import { createIPCContext, type IPCContext } from './ipc/context.ts';
import { registerCourseIPC } from './ipc/courses.ts';
import { registerPlanIPC } from './ipc/plans.ts';
import { registerHomeworkIPC } from './ipc/homework.ts';
import { registerLibraryIPC } from './ipc/library.ts';
import { registerMaterialIPC } from './ipc/materials.ts';
import { createPluginWorkspace } from './ipc/plugins.ts';
import { startReminders } from './ipc/reminders.ts';
import { registerSettingsIPC } from './ipc/settings.ts';
import { registerUpdateIPC } from './ipc/updates.ts';
import { watchLibrary } from '../services/filesystem/watch.ts';
import { Repository } from '../services/storage/repository.ts';
import { KeychainLoginStore } from '../services/website/login-storage.ts';
import { SettingsService } from '../services/storage/settings.ts';
import { portableDirectory } from '../services/storage/portable.ts';
import {
  productName,
  applicationID,
  encryptionApplicationName,
  applicationDataDirectory,
} from '../services/storage/application-identity.ts';
import { DataUpgradeService, startupLibraryPath } from '../services/update/data-upgrade.ts';
import type { RestoreSource } from '../services/storage/upgrade-backup.ts';
import { ChatService } from '../services/ai/chat.ts';
import { AIConnectionTest } from '../services/ai/connection.ts';
import { MCPServer } from '../services/mcp/server.ts';
import type { ToolProvider } from '../services/mcp/tools.ts';
import { createRepositoryTools } from '../services/mcp/repository-tools.ts';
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
let settings: SettingsService;
const aiConnectionTest = new AIConnectionTest();
let dataUpgrades: DataUpgradeService;
let chat: ChatService;
let server: MCPServer;
let toolProvider: ToolProvider;
let watcher: ReturnType<typeof watchLibrary> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let quitting = false;
let quitReadyToExit = false;
let switching = false;
let settingsSettled: () => Promise<unknown> = () => Promise.resolve();
let clearMaterials: () => void;
let reminders: ReturnType<typeof startReminders> | undefined;
let rendererURL = '';
const post = (name: string, value: unknown) => {
  if (mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send('teachshelf:' + name, value);
};
const workspace = {
  getRepository: () => repository,
  isUnavailable: () => switching || quitting,
};
const plugins = createPluginWorkspace({
  ...workspace,
  portableRoot,
  post,
  isQuitting: () => quitting,
  setSwitching: (value) => {
    switching = value;
  },
});
async function startMCP(config: Settings['mcp'] = settings.view().mcp) {
  await server?.stop();
  if (config.enabled) {
    server = new MCPServer({ port: config.port, token: config.token!, tools: toolProvider });
    await server.start();
  }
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
    await reminders?.cancelScripts();
    websitesClosed = true;
    await plugins.close();
    await plugins.waitForWebsite();
    await settingsSettled();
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
    clearMaterials();
    plugins.clearProposals();
    // A login-storage failure must not leave the renderer pointing at the old
    // library after the new repository has already been committed.
    try {
      await plugins.setup();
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
          await plugins.setup();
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

async function restoreLibrary(
  repo: Repository,
  source: RestoreSource,
  guard: WorkspaceGuard,
  guarded: IPCContext['guarded'],
) {
  switching = true;
  aiConnectionTest.cancel();
  const onChanged = repo.onChanged;
  repo.onChanged = undefined;
  let failure: unknown;
  let restoreBlocked = false;
  let websitesClosed = false;
  try {
    websitesClosed = true;
    await plugins.close();
    await plugins.waitForWebsite();
    await settingsSettled();
    await chat?.close();
    await server?.stop();
    await watcher?.close();
    if (timer) clearTimeout(timer);
    await guarded(guard, (active) => active.restoreBackup(source));
    if (process.platform === 'darwin') mainWindow.closeFilePreview();
    clearMaterials();
    plugins.clearProposals();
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
          await plugins.setup();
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
}

function installIPC() {
  const ipc = createIPCContext(mainWindow, rendererURL, workspace);
  clearMaterials = registerMaterialIPC(ipc);
  registerLibraryIPC(ipc, switchLibrary, (repo, source, guard) =>
    restoreLibrary(repo, source, guard, ipc.guarded),
  );
  registerCourseIPC(ipc, plugins.importProposal);
  registerPlanIPC(ipc);
  registerHomeworkIPC(ipc);
  plugins.registerIPC(ipc);
  reminders!.registerIPC(ipc);
  settingsSettled = registerSettingsIPC(ipc, {
    settings,
    aiConnectionTest,
    getChat: () => chat,
    mcpPort: () => server?.port,
    startMCP,
  });
  registerUpdateIPC(ipc, () => dataUpgrades, settingsSettled, !!portableRoot);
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
        { label: '恢复默认工作台', click: action('restore-default-workbench') },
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
  reminders = startReminders(
    workspace,
    () => mainWindow,
    () => post('menu', 'reminders'),
    testRoot,
  );
  repository.onChanged = (snapshot) => {
    nativeTheme.themeSource = snapshot.state.appearance as Appearance;
    post('changed', snapshot);
  };
  nativeTheme.themeSource = repository.snapshot().state.appearance as Appearance;
  if (settings.warning) repository.warnings.push(settings.warning);
  await plugins.setup();
  setupChat();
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
    void plugins.close().catch(() => {});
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
  aiConnectionTest.cancel();
  if (timer) clearTimeout(timer);
  void (async () => {
    await Promise.allSettled([
      plugins.waitForPackage(),
      plugins.waitForWebsite(),
      settingsSettled(),
      chat?.close(),
      watcher?.close(),
      reminders?.stop(),
    ]);
    await Promise.allSettled([plugins.close(), server?.stop()]);
    await repository?.close();
  })().finally(() => {
    quitReadyToExit = true;
    app.quit();
  });
});
