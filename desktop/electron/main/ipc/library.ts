import path from 'node:path';
import { app, dialog, shell } from 'electron';
import { z } from 'zod';
import type { Snapshot, WorkspaceGuard } from '../../../shared/api.ts';
import type { LibraryState } from '../../../shared/model.ts';
import { libraryKind, semesterStatus } from '../../services/storage/library-catalog.ts';
import { initialSemester, semesterSetup } from '../../services/storage/semester-setup.ts';
import { copyLibrary, type Repository } from '../../services/storage/repository.ts';
import type { SettingsService } from '../../services/storage/settings.ts';
import type { RestoreSource } from '../../services/storage/upgrade-backup.ts';
import { registerSearchIPC } from './search.ts';
import { registerBackupIPC } from './backups.ts';
import { none, type IPCContext } from './context.ts';

export function openingSnapshot(repo: Repository, settings: SettingsService): Snapshot {
  const snapshot = repo.snapshot();
  snapshot.openedAs = settings.knownLibraries().find((entry) => entry.root === repo.root)?.kind;
  return snapshot;
}

export function registerLibraryIPC(
  context: IPCContext,
  settings: SettingsService,
  switchLibrary: (
    root: string,
    workspaceID: string,
    newLibraryName?: string,
    initial?: LibraryState,
  ) => Promise<Snapshot>,
  restoreLibrary: (
    repo: Repository,
    source: RestoreSource,
    guard: WorkspaceGuard,
  ) => Promise<Snapshot>,
) {
  const { handle, getRepository, mainWindow, chooseDirectory, isUnavailable } = context;
  handle('snapshot', none, () => openingSnapshot(getRepository(), settings));
  handle('revealLibrary', none, async () => {
    const error = await shell.openPath(getRepository().root);
    if (error) throw new Error(error);
  });
  handle('sync', none, () => getRepository().sync());
  const id = z.string().uuid();
  const libraryName = z.string().trim().min(1).max(60);
  function checkWorkspace(workspaceID: string) {
    if (isUnavailable() || getRepository().workspaceID !== workspaceID)
      throw new Error('资料库已切换或正在关闭，请在当前资料库重试');
  }
  const list = () => settings.listLibraries(getRepository().root);
  handle('listLibraries', none, list);
  registerSearchIPC(context, settings);
  handle(
    'createLibrary',
    z.tuple([libraryName, libraryKind, id, semesterSetup.optional()]),
    async (name, kind, workspace, setup) => {
      checkWorkspace(workspace);
      if (setup && kind !== 'semester') throw new Error('普通资料库不能配置学期');
      const initial =
        setup &&
        initialSemester(
          name,
          setup,
          setup.inheritPreferences || setup.schedule === 'inherit'
            ? getRepository().state
            : undefined,
        );
      const root = await settings.createLibraryDirectory(name, kind, setup?.current);
      try {
        return await switchLibrary(root, workspace, name, initial);
      } finally {
        await settings.releaseLibraryDirectory(root);
      }
    },
  );
  handle('switchLibrary', z.tuple([id, id]), async (key, workspace) => {
    checkWorkspace(workspace);
    return switchLibrary(await settings.resolveLibraryPath(key), workspace);
  });
  handle(
    'updateLibrary',
    z.tuple([id, libraryName, libraryKind, id, semesterStatus.optional()]),
    async (key, name, kind, workspace, status) => {
      checkWorkspace(workspace);
      await settings.updateLibrary(key, name, kind, status);
      checkWorkspace(workspace);
      return list();
    },
  );
  handle('forgetLibrary', z.tuple([id, id]), async (key, workspace) => {
    checkWorkspace(workspace);
    await settings.forgetLibrary(key);
    checkWorkspace(workspace);
    return list();
  });
  handle('importLibrary', none, async () => {
    const workspace = getRepository().workspaceID;
    const source = await chooseDirectory('选择原版资料库（含 library.json 的文件夹）');
    if (!source) return null;
    checkWorkspace(workspace);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '选择副本资料库保存位置',
      defaultPath: path.join(app.getPath('documents'), '课屿跨平台资料库'),
    });
    if (result.canceled || !result.filePath) return null;
    checkWorkspace(workspace);
    const destination = await settings.validateLibraryPath(result.filePath, true);
    await copyLibrary(source, destination);
    return switchLibrary(destination, workspace);
  });
  handle('openLibrary', none, async () => {
    const workspace = getRepository().workspaceID;
    const root = await chooseDirectory('打开跨平台资料库');
    return root ? switchLibrary(root, workspace) : null;
  });
  registerBackupIPC(context, settings, switchLibrary, restoreLibrary);
}
