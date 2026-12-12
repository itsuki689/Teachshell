import { dialog, ipcMain, type BrowserWindow } from 'electron';
import { z } from 'zod';
import type { DesktopAPI, WorkspaceGuard } from '../../../shared/api.ts';
import type { Repository } from '../../services/storage/repository.ts';
import { schemas, trustedSender } from '../validation.ts';

export const none = z.tuple([]);
export const oneID = z.tuple([schemas.id]);
export const optionalID = schemas.id.nullish().transform((v) => v ?? undefined);
export const scheduleDate = z.union([z.number().finite(), z.string().datetime({ offset: true })]);
export const workspaceGuard = z
  .object({ root: z.string().min(1).max(32768), revision: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();

export interface WorkspaceAccess {
  getRepository(): Repository;
  isUnavailable(): boolean;
}

export function createIPCContext(
  mainWindow: BrowserWindow,
  rendererURL: string,
  { getRepository, isUnavailable }: WorkspaceAccess,
) {
  function handle<S extends z.ZodType<unknown[]>>(
    name: keyof DesktopAPI,
    args: S,
    fn: (...input: z.output<S>) => unknown,
  ) {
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
      if (isUnavailable()) throw new Error('资料库正在切换或关闭，请稍候');
      const parsed = args.parse(input) as z.output<S>;
      const context = getRepository(),
        workspace = context.workspaceID,
        changesWorkspace = [
          'openLibrary',
          'importLibrary',
          'restoreLibrary',
          'restoreLibraryCopy',
          'createLibrary',
          'switchLibrary',
        ].includes(name);
      const invoke = async () => fn(...parsed);
      const result = changesWorkspace ? await invoke() : await context.withRequestWorkspace(invoke);
      if (!changesWorkspace && (context !== getRepository() || workspace !== context.workspaceID))
        throw new Error('资料库已切换，请在当前资料库重新操作');
      return result;
    });
  }
  const guarded = <T>(
    guard: WorkspaceGuard | undefined,
    action: (repo: Repository) => Promise<T>,
    latestPreference = false,
  ) => {
    const active = getRepository();
    return active.withRevisionGuard(
      () => {
        if (
          active !== getRepository() ||
          (guard &&
            (active.root !== guard.root ||
              (!latestPreference && active.revision !== guard.revision)))
        )
          throw new Error('资料库或日程已变化，请重新选择发生项');
      },
      () => action(active),
    );
  };
  async function chooseDirectory(title: string) {
    const result = await dialog.showOpenDialog(mainWindow, {
      title,
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0];
  }
  return { handle, guarded, chooseDirectory, mainWindow, getRepository, isUnavailable };
}

export type IPCContext = ReturnType<typeof createIPCContext>;
