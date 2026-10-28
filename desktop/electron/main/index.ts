import { validateAppearancePatch } from '../../shared/appearance.ts';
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
  session,
  clipboard,
  powerMonitor,
} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { watchLibrary } from '../services/filesystem/watch.ts';
import { z } from 'zod';
import { Repository, copyLibrary } from '../services/storage/repository.ts';
import { SettingsService } from '../services/storage/settings.ts';
import { DataUpgradeService, startupLibraryPath } from '../services/update/data-upgrade.ts';
import { ReleaseService } from '../services/update/releases.ts';
import { WebsiteBrowser } from '../services/website/browser.ts';
import { ChatService } from '../services/ai/chat.ts';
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
  schemas,
  trustedSender,
} from './validation.ts';
import { teachingPage, downloadFile } from '../services/website/download.ts';
import { digest } from '../services/storage/atomic.ts';
import { component, safePath, exists } from '../services/filesystem/paths.ts';
import type { Settings, WebsiteResult } from '../../shared/api.ts';
import { exportMaterials } from '../services/resource/export.ts';
import { HomeworkService } from '../services/resource/homework.ts';
import { canOpenDocument } from '../services/resource/openable.ts';
import { installTeachingIPC } from './teaching-ipc.ts';
import { installWebsiteUpdateIPC } from './website-update-ipc.ts';
import { teachingConnections } from '../services/website/teaching.ts';
import { swiftNow } from '../../shared/model.ts';
let clearTeachingPreviews: (() => void) | undefined;
let websiteUpdates: ReturnType<typeof installWebsiteUpdateIPC> | undefined;
let suspended = false;
const foregroundWebsiteActions = new Set([
  'openWebsite',
  'inspectWebsite',
  'importWebsite',
  'connectWebsite',
  'previewWebsiteAssignment',
  'applyWebsiteAssignment',
  'disconnectWebsite',
  'updateWebsiteOptions',
  'resolveWebsiteDeadline',
  'rememberWebsiteLogin',
  'retryWebsiteLogin',
]);
const testRoot = process.env.TEACHSHELF_TEST_ROOT;
// Keep the existing data location across the Teachshell product-name change.
app.setPath(
  'userData',
  testRoot
    ? path.join(testRoot, 'app-data')
    : path.join(app.getPath('appData'), 'teachshelf-desktop'),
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
let dataUpgrades: DataUpgradeService;
const releases = new ReleaseService({
  version: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
});
let updateDownload: Promise<unknown> | undefined;
let website: WebsiteBrowser;
const closingWebsites = new WeakMap<WebsiteBrowser, Promise<void>>();
function closeWebsite() {
  const current = website;
  if (!current) return Promise.resolve();
  let operation = closingWebsites.get(current);
  if (!operation) {
    operation = current.flushLogin().finally(() => current.close());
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
let switching = false;
let settingsChanges: Promise<unknown> = Promise.resolve();
let rendererURL = '';
const proposals = new Map<
  string,
  { result: WebsiteResult; root: string; revision: string; created: number }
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
const post = (name: string, value: unknown) => {
  if (mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send('teachshelf:' + name, value);
};
async function setupWebsite() {
  const instance = new WebsiteBrowser(
    path.join(__dirname, 'website-scripts'),
    digest(repository.root).slice(0, 16),
    {
      onLoginState: (status) => {
        if (website === instance && !quitting) {
          post('website-login', status);
          websiteUpdates?.notify();
        }
      },
    },
  );
  website = instance;
  await instance.prepareLogin();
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
  const previous = repository;
  const nextUpgrades = new DataUpgradeService(app.getPath('userData'), app.getVersion());
  let next: Repository | undefined;
  let saved = false;
  let paused = false;
  try {
    await websiteUpdates?.();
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
    previews.clear();
    proposals.clear();
    clearTeachingPreviews?.();
    // A login-storage failure must not leave the renderer pointing at the old
    // library after the new repository has already been committed.
    try {
      await closeWebsite();
    } catch (error) {
      repository.warnings.push('旧网站会话保存失败：' + String(error));
    }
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
      if (paused) {
        setupChat();
        await watch();
        await startMCP();
      }
    }
    throw error;
  } finally {
    switching = false;
    try {
      await websiteUpdates?.start();
    } catch (error) {
      repository.warnings.push('后台巡检暂不可用：' + String(error));
      post('changed', repository.snapshot());
    }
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
      const context = repository;
      const result =
        foregroundWebsiteActions.has(name) && websiteUpdates
          ? await websiteUpdates.foreground(async () => fn(...parsed))
          : await fn(...parsed);
      if (context !== repository && name !== 'openLibrary' && name !== 'importLibrary')
        throw new Error('资料库已切换，请在当前资料库重新操作');
      return result;
    });
  clearTeachingPreviews = installTeachingIPC({
    handle,
    repository: () => repository,
    browser: () => website,
    proposals,
  });
  websiteUpdates = installWebsiteUpdateIPC({
    handle,
    repository: () => repository,
    browser: () => website,
    cacheRoot: path.join(app.getPath('userData'), 'WebsiteDownloads'),
    background: {
      settingsRoot: path.join(app.getPath('userData'), 'WebsitePreferences'),
      readiness: () => {
        const login = website.loginStatus();
        return {
          online: net.isOnline(),
          idle: !switching && !quitting && !suspended,
          loginState: login.loginState,
          accountID: login.accountID,
          allowSessionProbe: login.canProbe,
        };
      },
      onChange: (status) => post('website-background', status),
    },
  });
  const none = z.tuple([]);
  handle('websiteLoginStatus', none, () => website.loginStatus());
  handle('rememberWebsiteLogin', z.tuple([z.boolean()]), (enabled) =>
    website.setRememberLogin(enabled),
  );
  handle('retryWebsiteLogin', none, () => website.retryLogin());
  const oneID = z.tuple([schemas.id]);
  const optionalID = schemas.id.nullish().transform((v) => v ?? undefined);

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
    z.tuple([optionalID, homeworkPath.optional()]),
    async (cid, relative) => {
      const repo = repository;
      const chosen = await dialog.showOpenDialog(mainWindow, {
        title: '复制文件到作业目录',
        properties: ['openFile', 'multiSelections'],
      });
      if (chosen.canceled) return { imported: 0, skipped: 0, errors: [] };
      if (repo !== repository) throw new Error('资料库已切换，请重试');
      return homework.importFiles(cid, relative ?? '', chosen.filePaths);
    },
  );
  handle('openHomework', z.tuple([optionalID, homeworkPath]), async (cid, relative) => {
    const file = await homework.resolve(cid, relative);
    if (!canOpenDocument(file)) throw new Error('该文件类型请在文件管理器中打开');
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
    let data: unknown;
    if (proposalID) {
      const proposal = proposals.get(proposalID);
      if (!proposal || proposal.root !== repo.root || Date.now() - proposal.created > 15 * 60000)
        throw new Error('课表预览已过期');
      data = proposal.result.data;
    } else {
      const chosen = await dialog.showOpenDialog(mainWindow, {
        title: '导入本科课表 JSON',
        properties: ['openFile'],
        filters: [{ name: '课表 JSON', extensions: ['json'] }],
      });
      if (chosen.canceled) return null;
      const p = chosen.filePaths[0];
      if ((await fs.stat(p)).size > 2 * 1024 * 1024) throw new Error('课表JSON过大');
      data = JSON.parse(await fs.readFile(p, 'utf8'));
    }
    if (repo !== repository) throw new Error('资料库已切换，请重试');
    const proposal = proposalID ? proposals.get(proposalID) : undefined;
    return repo.withMutationGuard(
      () => {
        if (proposal && repo.snapshot().revision !== proposal.revision)
          throw new Error('资料库已变化，请重新读取课表预览');
      },
      () => repo.importTimetable(data),
    );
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
    ]),
    (id, input) => repository.saveTimetableSettings(id, input),
  );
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
      const immediate = Object.keys(input).length === 1 && input.accentColor === undefined;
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
  handle('deleteTasks', z.tuple([schemas.ids]), (ids) => repository.deleteTasks(ids));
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
    clipboard.writeText(JSON.stringify({ mcpServers: { teachshelf: config } }, null, 2));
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
  handle('saveSettings', z.tuple([settingsInput]), (input) => {
    const active = repository;
    const operation = settingsChanges.then(async () => {
      const previous = settings.view();
      const restart =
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
  handle(
    'openWebsite',
    z.tuple([z.string().url().max(3000), z.enum(['teaching', 'timetable'])]),
    (url, kind) => website.open(url, kind),
  );
  handle('inspectWebsite', z.tuple([z.enum(['teaching', 'timetable'])]), async (kind) => {
    const repo = repository;
    const result = await website.inspect(kind);
    if (repo !== repository) throw new Error('资料库已切换，请重新读取');
    await repo.sync();
    const proposalID = randomUUID();
    for (const [key, value] of proposals)
      if (Date.now() - value.created > 15 * 60000) proposals.delete(key);
    while (proposals.size >= 100) proposals.delete(proposals.keys().next().value!);
    proposals.set(proposalID, {
      result,
      root: repository.root,
      revision: repository.snapshot().revision,
      created: Date.now(),
    });
    return { ...result, proposalID };
  });
  handle(
    'importWebsite',
    z.tuple([
      z
        .object({
          proposalID: z.string().uuid(),
          courseID: optionalID,
          fileKeys: z.array(z.string().max(4000)).min(1).max(500),
        })
        .strict(),
    ]),
    async (input) => {
      const proposal = proposals.get(input.proposalID);
      if (
        !proposal ||
        proposal.root !== repository.root ||
        Date.now() - proposal.created > 15 * 60000
      )
        throw new Error('网站导入预览已过期，请重新读取');
      const page = teachingPage.parse(proposal.result.data);
      if (page.kind === 'course') throw new Error('请进入资料页面后选择文件');
      if (
        input.courseID &&
        teachingConnections(repository.state).some(
          (connection) =>
            connection.courseID === input.courseID &&
            connection.accountID === page.accountID &&
            connection.remoteCourseID === page.courseID,
        )
      )
        throw new Error(
          '此课程已绑定教学网站，请使用批量更新审核导入或核验资料，以保留来源与历史版本',
        );
      const check = async () => {
        const current = teachingPage.parse((await website.inspect('teaching')).data);
        if (
          current.accountID !== page.accountID ||
          current.courseID !== page.courseID ||
          JSON.stringify(current.files) !== JSON.stringify(page.files)
        )
          throw new Error('网站账号或资料列表已变化，请重新读取');
      };
      await check();
      const repo = repository;
      await repo.sync();
      if (repo.snapshot().revision !== proposal.revision)
        throw new Error('资料库已变化，请重新读取预览');
      const files = input.fileKeys.map((key: string) => {
        const file = page.files.find((f) => f.key === key);
        if (!file) throw new Error('预览不包含此文件');
        return file;
      });
      const cache = path.join(app.getPath('userData'), 'WebsiteDownloads');
      await fs.mkdir(cache, { recursive: true });
      const canonicalCache = await fs.realpath(cache);
      const paths: string[] = [];
      for (const file of files) {
        const bucket = await safePath(
          canonicalCache,
          digest(page.accountID + ':' + page.courseID + ':' + file.key),
          true,
        );
        await fs.mkdir(bucket, { recursive: true });
        const target = await safePath(bucket, component(file.name, 218), true);
        const temp = await safePath(bucket, randomUUID() + '.download', true);
        try {
          await downloadFile(website.fetch as typeof fetch, file.url, temp, file.name);
          if (await exists(target)) await fs.unlink(target);
          await fs.rename(temp, target);
          paths.push(target);
        } finally {
          await fs.rm(temp, { force: true });
        }
      }
      await check();
      if (repo !== repository) throw new Error('资料库已切换，请重新读取');
      return repo.withMutationGuard(
        () => {
          if (repo.snapshot().revision !== proposal.revision)
            throw new Error('资料库已变化，请重新读取');
        },
        () => repo.importFiles(paths, { courseID: input.courseID, category: '课件', copy: true }),
      );
    },
  );
}
function menu() {
  const action = (value: string) => () => post('menu', value);
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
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
  settings = await new SettingsService(app.getPath('userData')).load();
  dataUpgrades = new DataUpgradeService(app.getPath('userData'), app.getVersion());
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
      if (!item || item.root !== repository.root || url.pathname !== '/content')
        return new Response('Not found', { status: 404 });
      const file = await repository.resolveMaterial(item.id);
      const response = await net.fetch(pathToFileURL(file).href, { headers: request.headers });
      const headers = new Headers(response.headers);
      headers.set(
        'Content-Type',
        item.mime === 'text/plain' ? 'text/plain; charset=utf-8' : item.mime,
      );
      headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
      headers.set('X-Content-Type-Options', 'nosniff');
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
    },
  });
  mainWindow.webContents.session.setPermissionRequestHandler((_web, _permission, callback) =>
    callback(false),
  );
  mainWindow.webContents.session.setPermissionCheckHandler(() => false);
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
    void (async () => {
      await websiteUpdates?.();
      await closeWebsite();
    })().catch(() => {});
  });
  rendererURL =
    !app.isPackaged && process.env.TEACHSHELF_DEV_URL === 'http://127.0.0.1:5173'
      ? 'http://127.0.0.1:5173/'
      : pathToFileURL(path.join(__dirname, '../dist/index.html')).href;
  installIPC();
  await websiteUpdates?.start();
  powerMonitor.on('suspend', () => {
    suspended = true;
    websiteUpdates?.notify();
  });
  powerMonitor.on('resume', () => {
    suspended = false;
    websiteUpdates?.notify();
  });
  mainWindow.on('focus', () => websiteUpdates?.notify());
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
  if (quitting) return;
  event.preventDefault();
  quitting = true;
  if (timer) clearTimeout(timer);
  void (async () => {
    await Promise.allSettled([
      websiteUpdates?.(),
      settingsChanges,
      chat?.close(),
      watcher?.close(),
    ]);
    await Promise.allSettled([closeWebsite(), server?.stop()]);
    await repository?.close();
  })().finally(() => app.quit());
});
