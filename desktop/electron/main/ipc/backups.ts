import path from 'node:path';
import { app, dialog } from 'electron';
import { z } from 'zod';
import type { Snapshot, WorkspaceGuard } from '../../../shared/api.ts';
import { libraryKind } from '../../services/storage/library-catalog.ts';
import {
  backupHistory,
  backupLibraries,
  backupName,
  prepareLibraryCopy,
  previewBackup,
  recordBackups,
} from '../../services/storage/library-backups.ts';
import type { Repository } from '../../services/storage/repository.ts';
import type { SettingsService } from '../../services/storage/settings.ts';
import type { RestoreSource } from '../../services/storage/upgrade-backup.ts';
import { none, workspaceGuard, type IPCContext } from './context.ts';

export function registerBackupIPC(
  { handle, getRepository, mainWindow, chooseDirectory, isUnavailable }: IPCContext,
  settings: SettingsService,
  switchLibrary: (root: string, workspaceID: string) => Promise<Snapshot>,
  restoreLibrary: (
    repo: Repository,
    source: RestoreSource,
    guard: WorkspaceGuard,
  ) => Promise<Snapshot>,
) {
  const profile = app.getPath('userData');
  const id = z.string().uuid();
  let pending: { token: string; workspace: string; source: RestoreSource } | undefined;
  let working = false;
  async function exclusive<T>(
    workspace: string,
    action: (repo: Repository, check: () => void) => Promise<T>,
  ) {
    const repo = getRepository();
    const check = () => {
      if (isUnavailable() || repo !== getRepository() || workspace !== repo.workspaceID)
        throw new Error('资料库已切换或正在关闭，请重试');
    };
    check();
    if (working) throw new Error('正在处理另一项备份或还原，请稍候');
    working = true;
    try {
      return await action(repo, check);
    } finally {
      working = false;
    }
  }
  async function selectBackup() {
    const chosen = await dialog.showOpenDialog(mainWindow, {
      title: '选择要还原的备份资料库',
      properties: ['openDirectory', 'treatPackageAsDirectory'],
    });
    const source = chosen.filePaths[0];
    return chosen.canceled || !source ? null : previewBackup(source);
  }
  async function remember(ids: string[]) {
    try {
      await recordBackups(profile, ids);
    } catch (error) {
      console.warn('备份已完成，但无法记录备份时间', error);
    }
  }
  handle('backupHistory', none, () => backupHistory(profile));
  handle('backupLibrary', none, () =>
    exclusive(getRepository().workspaceID, async (repo, check) => {
      const entry = settings.knownLibraries().find((e) => e.root === repo.root);
      const result = await dialog.showSaveDialog(mainWindow, {
        title: '备份完整资料库',
        defaultPath: path.join(app.getPath('documents'), backupName(entry?.name ?? '资料库')),
      });
      if (result.canceled || !result.filePath) return null;
      check();
      const destination = await settings.validateLibraryPath(result.filePath, true);
      check();
      if (settings.knownLibraries().some((e) => !path.relative(e.root, destination)))
        throw new Error('备份目录不能是已有资料库的位置，请选择新文件夹');
      const saved = await repo.backup(destination);
      if (entry) await remember([entry.id]);
      return saved;
    }),
  );
  handle('backupLibraries', z.tuple([z.array(id).nonempty(), id]), (ids, workspace) =>
    exclusive(workspace, async (repo, check) => {
      const parent = await chooseDirectory('选择存放所选资料库备份的文件夹');
      if (!parent) return null;
      check();
      const results = await backupLibraries(ids, parent, repo, settings, check);
      await remember(results.filter((r) => r.path).map((r) => r.id));
      return results;
    }),
  );
  handle('previewBackup', z.tuple([id]), (workspace) =>
    exclusive(workspace, async (_, check) => {
      pending = undefined;
      const choice = await selectBackup();
      if (!choice) return null;
      check();
      pending = { token: choice.preview.token, source: choice.source, workspace };
      return choice.preview;
    }),
  );
  handle(
    'restoreLibraryCopy',
    z.tuple([id, z.string().trim().min(1).max(60), libraryKind, id]),
    (token, name, kind, workspace) =>
      exclusive(workspace, async (repo, check) => {
        if (!pending || pending.token !== token || pending.workspace !== workspace)
          throw new Error('备份预览已失效，请重新选择');
        const { source } = pending;
        const root = await settings.createLibraryDirectory(name, kind);
        try {
          check();
          await repo.withWorkspace(() => prepareLibraryCopy(source, root, settings, check));
          pending = undefined;
          try {
            check();
            return await switchLibrary(root, workspace);
          } catch (error) {
            throw new Error('副本已保存，但未能打开。副本位置为 ' + root + '\n' + String(error), {
              cause: error,
            });
          }
        } finally {
          await settings.releaseLibraryDirectory(root);
        }
      }),
  );
  handle('restoreLibrary', z.tuple([workspaceGuard]), (guard) =>
    exclusive(getRepository().workspaceID, async (repo, check) => {
      const choice = await selectBackup();
      if (!choice) return null;
      check();
      const { preview, source } = choice;
      const target = settings.knownLibraries().find((e) => e.root === repo.root);
      const state = repo.state;
      const warning = preview.missing
        ? `\n备份时已有 ${preview.missing} 份库内资料缺失。还原会保留这些资料的记录和关联，无法恢复缺失的文件。`
        : '';
      const decision = await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: '还原备份',
        message: '用此备份还原当前资料库？',
        detail: `备份「${preview.name}」 · ${preview.courses} 门课程 · ${preview.materials} 份资料 · ${preview.tasks} 项计划\n${preview.path}\n\n当前资料库「${target?.name ?? '当前库'}」 · ${state.courses.length} 门课程 · ${state.materials.length} 份资料 · ${state.tasks.length} 项计划\n${repo.root}${warning}\n当前索引、资料及聊天将保留在 History 中。外部引用文件保持原位。`,
        buttons: ['取消', '还原备份'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (decision.response !== 1) return null;
      check();
      return restoreLibrary(repo, source, guard);
    }),
  );
}
