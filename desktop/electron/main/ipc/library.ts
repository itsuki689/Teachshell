import path from 'node:path';
import { app, dialog, shell } from 'electron';
import { z } from 'zod';
import type { Snapshot, WorkspaceGuard } from '../../../shared/api.ts';
import { copyLibrary, type Repository } from '../../services/storage/repository.ts';
import type { SettingsService } from '../../services/storage/settings.ts';
import { inspectRestoreSource, type RestoreSource } from '../../services/storage/upgrade-backup.ts';
import { none, workspaceGuard, type IPCContext } from './context.ts';

export function registerLibraryIPC(
  { handle, getRepository, mainWindow, chooseDirectory, isUnavailable }: IPCContext,
  settings: SettingsService,
  switchLibrary: (root: string, workspaceID: string, createSemester?: string) => Promise<Snapshot>,
  restoreLibrary: (
    repo: Repository,
    source: RestoreSource,
    guard: WorkspaceGuard,
  ) => Promise<Snapshot>,
) {
  handle('snapshot', none, () => getRepository().snapshot());
  handle('revealLibrary', none, async () => {
    const error = await shell.openPath(getRepository().root);
    if (error) throw new Error(error);
  });
  handle('sync', none, () => getRepository().sync());
  const id = z.string().uuid();
  const semesterName = z.string().trim().min(1).max(60);
  function checkWorkspace(workspaceID: string) {
    if (isUnavailable() || getRepository().workspaceID !== workspaceID)
      throw new Error('学期已切换或正在关闭，请在当前学期重试');
  }
  const list = () => settings.listSemesterLibraries(getRepository().root);
  handle('semesterLibraries', none, list);
  handle('createSemesterLibrary', z.tuple([semesterName, id]), async (name, workspace) => {
    checkWorkspace(workspace);
    const root = await settings.createSemesterDirectory(name);
    try {
      return await switchLibrary(root, workspace, name);
    } finally {
      await settings.releaseSemesterDirectory(root);
    }
  });
  handle('switchSemesterLibrary', z.tuple([id, id]), async (key, workspace) => {
    checkWorkspace(workspace);
    return switchLibrary(await settings.semesterLibraryPath(key), workspace);
  });
  handle('renameSemesterLibrary', z.tuple([id, semesterName, id]), async (key, name, workspace) => {
    checkWorkspace(workspace);
    await settings.renameSemesterLibrary(key, name);
    checkWorkspace(workspace);
    return list();
  });
  handle('forgetSemesterLibrary', z.tuple([id, id]), async (key, workspace) => {
    checkWorkspace(workspace);
    await settings.forgetSemesterLibrary(key);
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
    const destination = await settings.validateSemesterPath(result.filePath, true);
    await copyLibrary(source, destination);
    return switchLibrary(destination, workspace);
  });
  handle('openLibrary', none, async () => {
    const workspace = getRepository().workspaceID;
    const root = await chooseDirectory('打开跨平台资料库');
    return root ? switchLibrary(root, workspace) : null;
  });
  handle('restoreLibrary', z.tuple([workspaceGuard]), async (guard) => {
    const repo = getRepository(),
      workspace = repo.workspaceID;
    const chosen = await dialog.showOpenDialog(mainWindow, {
      title: '选择要还原的备份资料库',
      properties: ['openDirectory', 'treatPackageAsDirectory'],
    });
    const source = chosen.filePaths[0];
    if (chosen.canceled || !source) return null;
    const confirmed = await inspectRestoreSource(source);
    const missing = confirmed.integrity?.missingMaterialIDs.length;
    const warning = missing
      ? `\n备份时已有 ${missing} 份库内资料缺失。还原会保留这些资料的记录和关联，无法恢复缺失的文件。`
      : '';
    const decision = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '还原备份',
      message: '用此备份还原当前资料库？',
      detail: `备份：${source}\n当前资料库：${repo.root}${warning}\n当前索引、资料及聊天将保留在 History 中。外部引用文件保持原位。`,
      buttons: ['取消', '还原备份'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (decision.response !== 1) return null;
    if (repo !== getRepository() || workspace !== repo.workspaceID || isUnavailable())
      throw new Error('资料库已切换，请重试');
    return restoreLibrary(repo, confirmed, guard);
  });
  handle('backupLibrary', none, async () => {
    const repo = getRepository();
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '备份完整资料库',
      defaultPath: path.join(
        app.getPath('documents'),
        '课屿备份-' + new Date().toISOString().slice(0, 10),
      ),
    });
    if (repo !== getRepository()) throw new Error('资料库已切换，请重试');
    return result.canceled || !result.filePath ? null : repo.backup(result.filePath);
  });
}
