import fs from 'node:fs/promises';
import path from 'node:path';
import { app, dialog, shell } from 'electron';
import type { DataUpgradeService } from '../../services/update/data-upgrade.ts';
import { ReleaseService } from '../../services/update/releases.ts';
import { none, type IPCContext } from './context.ts';

export function registerUpdateIPC(
  { handle, mainWindow, getRepository, isUnavailable }: IPCContext,
  getUpgrades: () => DataUpgradeService,
  settingsSettled: () => Promise<unknown>,
  portable: boolean,
) {
  const releases = new ReleaseService({
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    portable,
  });
  let updateDownload: Promise<unknown> | undefined;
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
  handle('dataUpgradeStatus', none, () => getUpgrades().view());
  handle('revealUpgradeBackup', none, () => {
    const backup = getUpgrades().view()?.backupPath;
    if (!backup) throw new Error('暂无升级备份');
    shell.showItemInFolder(path.join(backup, 'backup.json'));
  });
  handle('downloadAppUpdate', none, () => {
    if (updateDownload) throw new Error('正在准备升级备份，请稍候');
    const current = getRepository();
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
      if (current !== getRepository() || isUnavailable())
        throw new Error('资料库已切换或关闭，请重试');
      await settingsSettled();
      // The library queue prevents concurrent writes while the backup is copied.
      const backupPath = await current.withWorkspace(() =>
        getUpgrades().backup(current.root, app.getVersion(), update.latestVersion),
      );
      if (current !== getRepository() || isUnavailable())
        throw new Error('资料库已切换或关闭；备份已保留，请重新检查更新');
      await shell.openExternal(update.downloadURL!);
      return { backupPath, fileName: update.fileName! };
    })().finally(() => {
      updateDownload = undefined;
    });
    return updateDownload;
  });
}
