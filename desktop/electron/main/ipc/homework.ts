import fs from 'node:fs/promises';
import { clipboard, dialog, shell } from 'electron';
import { z } from 'zod';
import { HomeworkService } from '../../services/resource/homework.ts';
import { canOpenDocument } from '../../services/resource/openable.ts';
import { schemas } from '../validation.ts';
import { optionalID, workspaceGuard, type IPCContext } from './context.ts';

export function registerHomeworkIPC({
  handle,
  guarded,
  getRepository,
  mainWindow,
  chooseDirectory,
}: IPCContext) {
  const homework = new HomeworkService(getRepository);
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
      const repo = getRepository();
      const chosen = await dialog.showOpenDialog(mainWindow, {
        title: directories ? '复制文件夹到作业目录' : '复制文件到作业目录',
        properties: [directories ? 'openDirectory' : 'openFile', 'multiSelections'],
      });
      if (chosen.canceled) return { imported: 0, skipped: 0, errors: [] };
      if (repo !== getRepository()) throw new Error('资料库已切换，请重试');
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
        homework.withResolvedPaths(cid, paths, async (files) => {
          await clipboard.writeText(files.join('\n'));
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
    const repo = getRepository();
    if (reset) return repo.setHomeworkFolder(cid);
    const selected = await chooseDirectory('选择课程作业目录');
    if (!selected) return null;
    if (repo !== getRepository()) throw new Error('资料库已切换，请重试');
    return repo.setHomeworkFolder(cid, selected);
  });
}
